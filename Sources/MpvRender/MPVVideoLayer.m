#import "MPVVideoLayer.h"

#import <OpenGL/gl3.h>
#import <OpenGL/OpenGL.h>
#import <dlfcn.h>
#import <stdatomic.h>
#import <mpv/client.h>
#import <mpv/render.h>
#import <mpv/render_gl.h>

static void *mpv_get_proc_address(void *ctx, const char *name) {
    (void)ctx;
    static void *opengl = NULL;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        opengl = dlopen("/System/Library/Frameworks/OpenGL.framework/OpenGL", RTLD_LAZY | RTLD_LOCAL);
    });
    return opengl ? dlsym(opengl, name) : NULL;
}

/// Marca a fila de render: no desenho, diz se estamos nela (pode bloquear até a hora do quadro)
/// ou na main (resize: nunca bloqueia).
static char kRenderQueueKey;

static CGLPixelFormatObj MPVCreatePixelFormat(void) {
    CGLPixelFormatAttribute core[] = {
        kCGLPFAOpenGLProfile, (CGLPixelFormatAttribute)kCGLOGLPVersion_3_2_Core,
        kCGLPFADoubleBuffer,
        kCGLPFAAccelerated,
        kCGLPFAAllowOfflineRenderers,
        0
    };
    // Sem perfil core (máquina muito antiga): perfil legado.
    CGLPixelFormatAttribute legacy[] = { kCGLPFADoubleBuffer, kCGLPFAAllowOfflineRenderers, 0 };
    CGLPixelFormatObj pix = NULL;
    GLint count = 0;
    if (CGLChoosePixelFormat(core, &pix, &count) == kCGLNoError && pix) return pix;
    pix = NULL;
    if (CGLChoosePixelFormat(legacy, &pix, &count) == kCGLNoError && pix) return pix;
    return NULL;
}

@interface MPVVideoLayer ()
- (void)renderFrameFromQueue;
@end

#pragma mark - Update callback (thread da mpv)

/// Alvo do update callback da mpv, separado da camada.
///
/// O callback roda numa thread da mpv a qualquer momento. Se recebesse a própria camada como
/// ponteiro cru, poderia reter um objeto já em -dealloc (retainCount 0) antes de o -shutdown
/// do dealloc remover o callback. Aqui o callback só toca no waker (que vive até depois do
/// set_update_callback(NULL), pois é ivar da camada e ivars são soltos depois do -dealloc) e
/// a camada é lida por referência fraca, que devolve nil para objeto em desalocação.
/// O callback nunca retém a camada: a leitura fraca só acontece já na fila de render.
@interface MPVRenderWaker : NSObject
- (instancetype)initWithLayer:(MPVVideoLayer *)layer queue:(dispatch_queue_t)queue;
- (void)wake;
@end

@implementation MPVRenderWaker {
    dispatch_queue_t _queue;
    __weak MPVVideoLayer *_layer;
    atomic_bool _pending;  // evita encher a fila quando a mpv pede vários updates seguidos
}

- (instancetype)initWithLayer:(MPVVideoLayer *)layer queue:(dispatch_queue_t)queue {
    if ((self = [super init])) {
        _queue = queue;
        _layer = layer;
        atomic_init(&_pending, false);
    }
    return self;
}

- (void)wake {
    if (atomic_exchange(&_pending, true)) return;
    dispatch_async(_queue, ^{
        atomic_store(&self->_pending, false);
        MPVVideoLayer *layer = self->_layer;
        [layer renderFrameFromQueue];
    });
}

@end

static void on_mpv_update(void *ctx) {
    // Proibido chamar mpv_render_* aqui (render.h): só agenda o trabalho na fila de render.
    [(__bridge MPVRenderWaker *)ctx wake];
}

#pragma mark - Camada

@implementation MPVVideoLayer {
    // Fixos pela vida da camada (criados no init, soltos no dealloc). Como o contexto GL nunca
    // muda, o mpv_render_context sempre é usado e liberado no contexto em que nasceu.
    CGLPixelFormatObj _pix;
    CGLContextObj _cgl;

    // Protegidos por _lock, sempre tomado DEPOIS de CGLLockContext(_cgl) (mesma ordem do CA
    // ao desenhar), e todo uso de _render acontece com _cgl corrente.
    NSLock *_lock;
    mpv_handle *_mpv;
    mpv_render_context *_render;
    BOOL _isShutdown;

    dispatch_queue_t _renderQueue;
    MPVRenderWaker *_waker;

    // Lido sem lock: "pare de desenhar" vale na hora, antes de o render context ser liberado.
    atomic_bool _stopping;
}

- (instancetype)init {
    if ((self = [super init])) {
        _lock = [NSLock new];
        atomic_init(&_stopping, false);
        dispatch_queue_attr_t attr =
            dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL, QOS_CLASS_USER_INTERACTIVE, 0);
        _renderQueue = dispatch_queue_create("iptvmac.mpv.render", attr);
        dispatch_queue_set_specific(_renderQueue, &kRenderQueueKey, &kRenderQueueKey, NULL);
        _waker = [[MPVRenderWaker alloc] initWithLayer:self queue:_renderQueue];

        _pix = MPVCreatePixelFormat();
        if (_pix && CGLCreateContext(_pix, NULL, &_cgl) != kCGLNoError) _cgl = NULL;

        // Como no IINA: síncrono, e quem dita o ritmo é a mpv (update callback), que chama
        // -display na fila de render. A main só desenha em resize/mudança de escala.
        self.asynchronous = NO;
        self.needsDisplayOnBoundsChange = YES;
        self.backgroundColor = CGColorGetConstantColor(kCGColorBlack);
        self.opaque = YES;
    }
    return self;
}

- (void)dealloc {
    [self shutdown];
    if (_cgl) CGLReleaseContext(_cgl);
    if (_pix) CGLReleasePixelFormat(_pix);
}

#pragma mark - Contexto GL

/// Trava o contexto GL e depois _lock, e torna o contexto corrente. Devolve o anterior.
- (CGLContextObj)beginGL {
    CGLLockContext(_cgl);
    [_lock lock];
    CGLContextObj previous = CGLGetCurrentContext();
    CGLSetCurrentContext(_cgl);
    return previous;
}

- (void)endGL:(CGLContextObj)previous {
    CGLSetCurrentContext(previous);
    [_lock unlock];
    CGLUnlockContext(_cgl);
}

#pragma mark - API

- (void)attachMPVHandle:(void *)mpvHandle completion:(void (^)(BOOL))completion {
    dispatch_async(_renderQueue, ^{
        BOOL ok = [self createRenderContextWithHandle:(mpv_handle *)mpvHandle];
        // Fora da fila de render: quem recebe vai chamar a API normal da mpv (loadfile), o que
        // render.h proíbe na thread de render.
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{ completion(ok); });
    });
}

- (BOOL)createRenderContextWithHandle:(mpv_handle *)handle {
    if (!_cgl) return NO;
    CGLContextObj previous = [self beginGL];
    BOOL ok = NO;
    if (!_isShutdown) {
        if (_render) {
            ok = (_mpv == handle);
        } else {
            mpv_opengl_init_params gl = { .get_proc_address = mpv_get_proc_address, .get_proc_address_ctx = NULL };
            mpv_render_param params[] = {
                { MPV_RENDER_PARAM_API_TYPE, (void *)MPV_RENDER_API_TYPE_OPENGL },
                { MPV_RENDER_PARAM_OPENGL_INIT_PARAMS, &gl },
                { MPV_RENDER_PARAM_INVALID, NULL },
            };
            mpv_render_context *render = NULL;
            if (mpv_render_context_create(&render, handle, params) >= 0 && render) {
                _render = render;
                _mpv = handle;
                // Dispara um update na hora; o waker só agenda (assíncrono), então não trava aqui.
                mpv_render_context_set_update_callback(_render, on_mpv_update, (__bridge void *)_waker);
                ok = YES;
            }
        }
    }
    [self endGL:previous];
    return ok;
}

- (void)shutdown {
    if (!_cgl) {
        // Sem contexto GL o render context nunca foi criado.
        [_lock lock];
        _isShutdown = YES;
        [_lock unlock];
        return;
    }
    // Espera um desenho em andamento (no máximo um quadro) e libera com o contexto certo corrente.
    CGLContextObj previous = [self beginGL];
    if (!_isShutdown) {
        _isShutdown = YES;
        if (_render) {
            // set_update_callback(NULL) só retorna sem callback em andamento; depois do free a
            // mpv não chama mais nada.
            mpv_render_context_set_update_callback(_render, NULL, NULL);
            mpv_render_context_free(_render);
            _render = NULL;
        }
        _mpv = NULL;
    }
    [self endGL:previous];
}

- (void)shutdownAsyncWithCompletion:(void (^)(void))completion {
    atomic_store(&_stopping, true);
    // Fila serial de render: espera o quadro em andamento sem travar a main, e o free acontece
    // com o mesmo _cgl corrente (beginGL dentro de -shutdown). O bloco retém a camada até lá.
    dispatch_async(_renderQueue, ^{
        [self shutdown];
        // Fora da fila de render: quem recebe chama a API cliente da mpv (quit/destroy).
        if (completion) dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), completion);
    });
}

#pragma mark - Fila de render

- (void)renderFrameFromQueue {
    if (!_cgl || atomic_load(&_stopping)) return;
    CGLContextObj previous = [self beginGL];
    BOOL wantsFrame = NO;
    if (!_isShutdown && _render) {
        wantsFrame = (mpv_render_context_update(_render) & MPV_RENDER_UPDATE_FRAME) != 0;
    }
    [self endGL:previous];
    if (!wantsFrame) return;

    // Desenha aqui mesmo, fora da main (como o IINA na mpvGLQueue). Transação explícita porque
    // esta thread não tem run loop para fechar a implícita.
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    [self display];
    [CATransaction commit];
    [CATransaction flush];
}

#pragma mark - CAOpenGLLayer

- (CGLPixelFormatObj)copyCGLPixelFormatForDisplayMask:(uint32_t)mask {
    if (_pix) return CGLRetainPixelFormat(_pix);
    return [super copyCGLPixelFormatForDisplayMask:mask];
}

- (CGLContextObj)copyCGLContextForPixelFormat:(CGLPixelFormatObj)pf {
    // Sempre o mesmo contexto: é nele que o mpv_render_context foi criado.
    if (_cgl) return CGLRetainContext(_cgl);
    return [super copyCGLContextForPixelFormat:pf];
}

- (BOOL)canDrawInCGLContext:(CGLContextObj)ctx pixelFormat:(CGLPixelFormatObj)pf
               forLayerTime:(CFTimeInterval)t displayTime:(const CVTimeStamp *)ts {
    return YES;
}

/// Chamado com `ctx` corrente e travado pelo CA (na fila de render ou, em resize, na main).
- (void)drawInCGLContext:(CGLContextObj)ctx pixelFormat:(CGLPixelFormatObj)pf
            forLayerTime:(CFTimeInterval)t displayTime:(const CVTimeStamp *)ts {
    [_lock lock];
    BOOL rendered = NO;
    if (!_isShutdown && _render && ctx == _cgl && !atomic_load(&_stopping)) {
        GLint fbo = 0;
        GLint viewport[4] = {0, 0, 0, 0};
        glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &fbo);
        glGetIntegerv(GL_VIEWPORT, viewport);
        if (viewport[2] > 0 && viewport[3] > 0) {
            mpv_opengl_fbo target = { .fbo = fbo, .w = viewport[2], .h = viewport[3], .internal_format = 0 };
            int flipY = 1;
            // Na fila de render espera a hora do quadro (ritmo certo); na main nunca trava.
            int block = dispatch_get_specific(&kRenderQueueKey) != NULL ? 1 : 0;
            mpv_render_param params[] = {
                { MPV_RENDER_PARAM_OPENGL_FBO, &target },
                { MPV_RENDER_PARAM_FLIP_Y, &flipY },
                { MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME, &block },
                { MPV_RENDER_PARAM_INVALID, NULL },
            };
            mpv_render_context_render(_render, params);
            rendered = YES;
        }
    }
    if (!rendered) {
        glClearColor(0, 0, 0, 1);
        glClear(GL_COLOR_BUFFER_BIT);
    }
    glFlush();
    // Só conta como swap se a mpv de fato desenhou um quadro.
    if (rendered) mpv_render_context_report_swap(_render);
    [_lock unlock];
}

@end

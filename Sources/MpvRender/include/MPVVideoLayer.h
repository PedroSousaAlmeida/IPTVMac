// Camada de vídeo da libmpv (render API OpenGL num CAOpenGLLayer), no estilo do IINA.
//
// Escrita em Objective-C de propósito: CAOpenGLLayer e as funções OpenGL são marcadas como
// deprecated desde o macOS 10.14 e o Swift emite um aviso para cada uso, sem jeito de
// silenciar por arquivo. Aqui o aviso é desligado só neste target (GL_SILENCE_DEPRECATION).
#import <QuartzCore/QuartzCore.h>

NS_ASSUME_NONNULL_BEGIN

@interface MPVVideoLayer : CAOpenGLLayer

/// Liga a camada a um `mpv_handle *` já inicializado (passado como void* para não expor os
/// tipos da mpv no header) e cria o mpv_render_context na fila de render, no contexto GL
/// fixo da camada. `completion` roda numa fila global (nunca na de render nem na main):
/// YES = render context pronto, já pode mandar o `loadfile` (render.h exige o render context
/// antes de começar a reprodução). Depois de `shutdown` chama completion(NO).
- (void)attachMPVHandle:(void *)mpvHandle
             completion:(void (NS_SWIFT_SENDABLE ^)(BOOL ok))completion;

/// Libera o mpv_render_context (com o contexto GL corrente) e para de desenhar.
/// Precisa ser chamado ANTES de mpv_terminate_destroy. Thread-safe e idempotente;
/// quando retorna, nenhum render nem callback de update está em andamento.
- (void)shutdown;

/// Como `shutdown`, mas sem bloquear quem chama (a main): para de desenhar na hora (flag
/// atômica) e libera o render context na fila de render da camada, no mesmo contexto GL fixo.
/// `completion` roda numa fila global depois que o render context foi liberado; só então é
/// seguro chamar mpv_terminate_destroy. Idempotente; pode ser misturado com `shutdown`.
- (void)shutdownAsyncWithCompletion:(nullable void (NS_SWIFT_SENDABLE ^)(void))completion;

@end

NS_ASSUME_NONNULL_END

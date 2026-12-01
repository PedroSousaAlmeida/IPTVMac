import { describe, expect, it } from 'vitest';
import { bannerView, updateMessage } from './updates';

const s = (x: Partial<DesktopUpdateState>): DesktopUpdateState => ({
  status: 'idle',
  current: '0.2.0',
  ...x,
});

describe('bannerView', () => {
  it('oferece a versão nova; "Depois" esconde só essa versão', () => {
    const avail = s({ status: 'available', version: '0.3.0' });
    expect(bannerView(avail, null)).toEqual({
      kind: 'offer',
      text: 'Nova versão 0.3.0 disponível',
    });
    expect(bannerView(avail, '0.3.0')).toBeNull();
    expect(bannerView(s({ status: 'available', version: '0.4.0' }), '0.3.0')?.kind).toBe('offer');
  });

  it('progresso do download e instalador', () => {
    const v = bannerView(s({ status: 'downloading', version: '0.3.0', percent: 40 }), null);
    expect(v).toMatchObject({ kind: 'downloading', percent: 40 });
    expect(v?.text).toContain('40%');
    expect(bannerView(s({ status: 'installing' }), null)?.kind).toBe('installing');
  });

  it('erro de busca automática não aparece; erro depois do "Atualizar agora" sim', () => {
    expect(bannerView(s({ status: 'error', error: 'offline' }), null)).toBeNull();
    expect(bannerView(s({ status: 'error', error: 'check', manual: true }), null)).toBeNull();
    expect(
      bannerView(s({ status: 'error', error: 'download', version: '0.3.0', manual: true }), null)
        ?.kind,
    ).toBe('error');
  });

  it('nada a mostrar sem estado, parado ou sem novidade', () => {
    expect(bannerView(null, null)).toBeNull();
    expect(bannerView(s({ status: 'none' }), null)).toBeNull();
    expect(bannerView(s({ status: 'disabled' }), null)).toBeNull();
  });
});

describe('updateMessage', () => {
  it('resultado da busca manual nas Configurações', () => {
    expect(updateMessage(s({ status: 'none', manual: true }))).toMatch(/mais nova/);
    expect(updateMessage(s({ status: 'none' }))).toBeNull();
    expect(updateMessage(s({ status: 'error', error: 'offline' }))).toMatch(/internet/);
    expect(updateMessage(s({ status: 'error', error: 'check' }))).toBeNull();
    expect(updateMessage(s({ status: 'available', version: '0.3.0' }))).toContain('0.3.0');
    expect(updateMessage(s({ status: 'disabled' }))).toMatch(/instalado/);
  });
});

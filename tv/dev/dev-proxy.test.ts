import { describe, expect, it } from 'vitest';
import { parseProxyTarget } from './dev-proxy';

describe('parseProxyTarget', () => {
  it('aceita só http(s) em ?url=', () => {
    const target = encodeURIComponent(
      'http://srv.example.test:8080/player_api.php?username=u&password=p',
    );
    expect(parseProxyTarget(`/?url=${target}`)?.href).toBe(
      'http://srv.example.test:8080/player_api.php?username=u&password=p',
    );
    expect(parseProxyTarget('/?url=file%3A%2F%2F%2Fetc%2Fpasswd')).toBeNull();
    expect(parseProxyTarget('/?url=nada')).toBeNull();
    expect(parseProxyTarget('/')).toBeNull();
    expect(parseProxyTarget(undefined)).toBeNull();
  });
});

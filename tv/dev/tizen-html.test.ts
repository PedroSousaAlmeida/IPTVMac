import { describe, expect, it } from 'vitest';
import { transformTizenHtml, WEBAPIS_SCRIPT } from './tizen-html';

const VITE_HTML = `<head><title>IPTV</title>
<script type="module" crossorigin src="./assets/index.js"></script>
<link rel="modulepreload" href="./assets/x.js">
<link rel="stylesheet" crossorigin href="./assets/index.css"></head>`;

describe('transformTizenHtml', () => {
  it('TV: injeta o webapis.js e troca o módulo por script clássico', () => {
    const html = transformTizenHtml(VITE_HTML);
    expect(html).toContain(WEBAPIS_SCRIPT);
    expect(html).toContain('<script defer src="./assets/index.js">');
    expect(html).toContain('<link rel="stylesheet" href="./assets/index.css">');
    expect(html).not.toContain('modulepreload');
    expect(html).not.toContain('crossorigin');
  });

  it('app de Windows: igual, mas sem o webapis.js', () => {
    const html = transformTizenHtml(VITE_HTML, { webapis: false });
    expect(html).not.toContain('$WEBAPIS');
    expect(html).toContain('<script defer src="./assets/index.js">');
  });
});

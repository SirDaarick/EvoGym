import { describe, it, expect } from 'vitest';
import { buildWhatsAppShareUrl } from './devicePairingStore';

describe('devicePairingStore', () => {
  it('builds a valid WhatsApp share URL with message and link', () => {
    const url = buildWhatsAppShareUrl('849-210', 'Sheila', 'https://evogym.app');
    expect(url).toContain('https://wa.me/?text=');
    expect(url).toContain('849-210');
    expect(url).toContain('Sheila');
    expect(decodeURIComponent(url)).toContain('https://evogym.app/profiles#codigo=849210');
    expect(decodeURIComponent(url)).toContain('15 minutos');
  });
});

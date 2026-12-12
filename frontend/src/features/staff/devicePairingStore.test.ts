import { describe, it, expect } from 'vitest';
import { buildWhatsAppShareUrl } from './devicePairingStore';

describe('devicePairingStore', () => {
  it('builds a valid WhatsApp share URL with message and link', () => {
    const url = buildWhatsAppShareUrl('849-210', 'Sheila', 'https://evogym.app');
    expect(url).toContain('https://wa.me/?text=');
    expect(url).toContain('849-210');
    expect(url).toContain('Sheila');
    expect(url).toContain('https%3A%2F%2Fevogym.app%2Fpair');
  });
});

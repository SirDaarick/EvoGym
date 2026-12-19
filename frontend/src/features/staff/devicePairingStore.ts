export interface PairingCode {
  code: string; // Formatted "849-210"
  rawCode: string; // "849210"
  staffId: string;
  createdAt: number;
  expiresAt: number;
  used: boolean;
}

/** The code travels in the fragment, which browsers never send to a server. */
export function buildPairingLink(rawCode: string, originUrl = window.location.origin): string {
  return `${originUrl}/profiles#codigo=${rawCode}`;
}

export function pairingCodeFromHash(hash: string): string | null {
  return /^#codigo=(\d{6})$/.exec(hash)?.[1] ?? null;
}

/**
 * WhatsApp share URL builder
 */
export function buildWhatsAppShareUrl(
  code: string,
  staffName: string,
  originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://evogym.app'
): string {
  const pairUrl = buildPairingLink(code.replace('-', ''), originUrl);
  const message = `Hola ${staffName}, tu código de acceso a EvoGym es: ${code}.\n\nAbre este enlace en tu teléfono y confirma:\n${pairUrl}\n\n(Válido por 15 minutos).`;
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

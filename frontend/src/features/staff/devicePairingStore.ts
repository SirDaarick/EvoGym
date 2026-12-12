export interface PairingCode {
  code: string; // Formatted "849-210"
  rawCode: string; // "849210"
  staffId: string;
  createdAt: number;
  expiresAt: number;
  used: boolean;
}

/**
 * WhatsApp share URL builder
 */
export function buildWhatsAppShareUrl(
  code: string,
  staffName: string,
  originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://evogym.app'
): string {
  const pairUrl = `${originUrl}/pair`;
  const message = `Hola ${staffName}, tu código de acceso a EvoGym es: ${code}.\n\nIngresa desde tu teléfono aquí:\n${pairUrl}\n\n(Válido por 10 minutos).`;
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

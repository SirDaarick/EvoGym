// Same rule as validate_owner_password in the API.
const MIN_LENGTH = 10;
const CHARACTER_KINDS = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/];

export const PASSWORD_RULE = `Usa al menos ${MIN_LENGTH} caracteres y combina 3 de estos: minúsculas, mayúsculas, números y símbolos.`;

export function passwordProblem(password: string): string {
  if (password.length < MIN_LENGTH) return `La contraseña debe tener al menos ${MIN_LENGTH} caracteres.`;
  if (CHARACTER_KINDS.filter(kind => kind.test(password)).length < 3) return 'Combina al menos 3: minúsculas, mayúsculas, números o símbolos.';
  return '';
}

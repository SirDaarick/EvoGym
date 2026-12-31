const KEY = 'evogym.adminEntered';
const TOTP_POSTPONED_KEY = 'evogym.totpPostponed';

/**
 * Marks that the Admin password was typed in this tab. A session restored from the cookie without this mark
 * must not open the Admin area: whoever sits at the computer would enter as Admin with one click.
 */
export const adminEntry = {
  mark: () => { window.sessionStorage.setItem(KEY, '1'); window.sessionStorage.removeItem(TOTP_POSTPONED_KEY); },
  clear: () => { window.sessionStorage.removeItem(KEY); window.sessionStorage.removeItem(TOTP_POSTPONED_KEY); },
  isMarked: () => window.sessionStorage.getItem(KEY) !== null,
  /** "Ahora no" on the authenticator screen lasts until the password is typed again. */
  postponeTotp: () => window.sessionStorage.setItem(TOTP_POSTPONED_KEY, '1'),
  isTotpPostponed: () => window.sessionStorage.getItem(TOTP_POSTPONED_KEY) !== null,
};

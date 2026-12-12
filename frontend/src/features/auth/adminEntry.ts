const KEY = 'evogym.adminEntered';

/**
 * Marks that the Admin password was typed in this tab. A session restored from the cookie without this mark
 * must not open the Admin area: whoever sits at the computer would enter as Admin with one click.
 */
export const adminEntry = {
  mark: () => window.sessionStorage.setItem(KEY, '1'),
  clear: () => window.sessionStorage.removeItem(KEY),
  isMarked: () => window.sessionStorage.getItem(KEY) !== null,
};

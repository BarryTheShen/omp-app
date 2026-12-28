/**
 * For a list that is read again while a read of it is still on its way: answers may come in another order than they were
 * asked for. Called as a read begins; what it gives says, once the answer is there, whether it is to be shown: not when
 * one asked for later has been.
 */
export function inOrder(): () => () => boolean {
  let asked = 0;
  let shown = 0;
  return () => {
    const mine = ++asked;
    return () => {
      if (mine < shown) return false;
      shown = mine;
      return true;
    };
  };
}

/**
 * Moves work into the POS cart from other screens (tables, orders, customers, dashboard)
 * without ever silently discarding an unsaved sale.
 */
import { loadCart, persistCart, flushCart, newCart, cartFromOrder } from './services/cart.js';
import { confirmDialog } from '../../shared/ui.js';

/** True when the cart has lines that exist only in the cart (no saved order behind them). */
export function cartHasUnsaved(cart) {
  return cart.lines.length > 0 && (!cart.orderId || cart.dirty);
}

/**
 * Replaces the user's cart (after confirmation if needed) and opens the POS.
 * `next` is either an order (resume/edit) or a partial cart (e.g. { channel, tableId }).
 */
export async function openInPos(ctx, next, { asOrder = false } = {}) {
  await flushCart();
  const cur = await loadCart(ctx.user);
  const target = asOrder ? cartFromOrder(next) : newCart(next);
  if (asOrder && cur.orderId === next.id && !cur.dirty) { ctx.navigate('pos'); return true; }
  if (cartHasUnsaved(cur)) {
    const ok = await confirmDialog({
      title: 'Replace the current sale?',
      message: `The sale in progress has ${cur.lines.length} item${cur.lines.length === 1 ? '' : 's'} that ${cur.orderId ? 'have unsaved changes' : 'aren’t saved as an order'}. Opening this will clear ${cur.orderId ? 'those changes' : 'them'}. Hold the current sale first if you need it.`,
      confirmLabel: 'Clear it and continue', danger: true
    });
    if (!ok) return false;
  }
  persistCart(ctx.user, target);
  await flushCart();
  ctx.navigate('pos');
  return true;
}

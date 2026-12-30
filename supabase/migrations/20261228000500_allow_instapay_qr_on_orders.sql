-- ============================================================================
-- Migration: 20261228000500_allow_instapay_qr_on_orders.sql
-- Purpose: Allow 'instapay_qr' in `public.orders.payment_method` check constraint
--          so QR-on-Delivery completions succeed in `complete_delivery_with_pin`.
-- ============================================================================

alter table public.orders
  drop constraint if exists orders_payment_method_check;

alter table public.orders
  add constraint orders_payment_method_check
  check (payment_method in ('cod', 'gcash', 'instapay_qr'));

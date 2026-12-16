# Cierre del acceso público a reservas (S-10, fase 6 de OEV Ops)

Task ClickUp `1dfqjx6wk8w`. Escrito el 2026-12-16.

## Orden (no cambiarlo)

**No mergear a `main` antes del paso 1.** Si alguien publica `main` con este front y sin la primera migración, `/book` deja de funcionar.

La rama `feat/sms-consent-a2p` toca el mismo bloque de `useCreateBooking.ts`. Al unirlas, conservar los 3 campos `sms_*` en `bookingFields` y aplicar antes `20261209190000_sms_consent_events.sql`. Si falta, la reserva da error en vez de perder el consentimiento.

1. Aplicar `20261216170000_public_booking_rpcs.sql` y `20261216171000_staff_rpcs_bound_to_login.sql`. No rompen el sitio publicado.
2. Publicar el front de este commit (Cristian). No hay edge functions que redeployar.
3. Confirmar que el chunk `assets/Book-*.js` de `orlandoeventvenue.org` contiene `create_public_booking` (no está en el `index-*.js` principal), y hacer una reserva de prueba hasta la pantalla de Stripe, sin pagar.
4. Aplicar `20261216172000_close_public_table_reads.sql`. Mejor la mañana siguiente: quien tenga `/book` abierto desde antes del publish verá un error al pagar y tendrá que recargar.
5. Comprobar con la anon key: `bookings`, `booking_staff_assignments`, `booking_cleaning_reports` y `staff_members` devuelven 0 filas. `/book` muestra los días ocupados y llega a Stripe. Un staff ve sus reservas, reportes y pagos.

La build 1 de iPhone sigue funcionando: solo lee con sesión, y las políticas nuevas le dan al staff lo suyo.

## Vuelta atrás del paso 4

Solo si las reservas web fallan. Reabre la lectura pública, así que es temporal.

```sql
CREATE POLICY "Allow anon to read bookings data" ON public.bookings FOR SELECT TO anon USING (true);
CREATE POLICY "Public can create pending booking" ON public.bookings FOR INSERT TO anon
  WITH CHECK (payment_status = 'pending' AND lifecycle_status = 'pending');
CREATE POLICY "Public can update own fresh pending booking" ON public.bookings FOR UPDATE TO anon
  USING (payment_status = 'pending' AND lifecycle_status = 'pending' AND created_at > now() - interval '2 days')
  WITH CHECK (payment_status = 'pending' AND lifecycle_status = 'pending');
```

## Encontrado y no tocado

- `inventory_locations` e `inventory_stock`: cualquiera con la llave pública puede leer, cambiar y borrar. `inventory_products`: leer, agregar y editar.
- `_cron_backup_20260803` y `brand_prompts` no tienen RLS.
- `get_access_code_for_reservation` devuelve nombre, email y teléfono con solo el número de reserva.

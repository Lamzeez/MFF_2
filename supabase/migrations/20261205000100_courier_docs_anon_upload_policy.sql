-- Allow unauthenticated courier applicants (anon) to upload driver's license
-- and OR/CR verification documents into the courier-docs/ prefix during signup.

begin;

drop policy if exists "Courier applicants can upload verification documents" on storage.objects;
create policy "Courier applicants can upload verification documents"
on storage.objects for insert
to anon, authenticated
with check (
  bucket_id in ('store-branding', 'foodie-uploads')
  and name like 'courier-docs/%'
);

commit;

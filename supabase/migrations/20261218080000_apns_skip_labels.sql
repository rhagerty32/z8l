-- Category labels the Mac asked Apple push to skip. A hidden Updates row
-- sends CATEGORY_UPDATES here so that mail does not become a banner.

alter table public.apns_devices
  add column if not exists skip_labels text;

# Changelog

## 1.1.0 (2026-12-20)

- **WhatsApp page** (opened from the popup): approved WhatsApp templates with body values, header (text, or an image, video or PDF link) and button values; up to 10 numbers or a CSV with a column per field; every row checked before sending; paced sends with Stop; "Sent on WhatsApp" list with Update status.
- Connection test for the Phone number ID and WABA ID that sends nothing.
- One idempotency key per batch and number: pressing Send again never sends twice. Account-level errors stop the run.
- **Remove key** also clears the WhatsApp settings and copied templates.
- No new permissions. SMS screens unchanged.

## 1.0.1 (2026-12-16)

- Errors after a failed send now stay visible until the form is edited, so an unconfirmed send is not resent by mistake.
- After a stopped or partly failed send, only numbers that surely got nothing stay in the number box.
- Numbers can be pasted one per line or space-separated.
- Bulk rows also appear in the popup's Sent messages; plain-language errors; redesigned Settings page; accessibility fixes.

## 1.0.0 (2026-12-15)

First Chrome Web Store release: quick send from the toolbar, right-click send, bulk CSV sends with row checks, delivery status, promotional-hours and consent checks.

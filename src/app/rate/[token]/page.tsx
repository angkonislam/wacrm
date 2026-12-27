// [CUSTOM — Angkon's fork] Public CSAT rating link page
// (Chatwoot-gap #4): no login, one-time token.
import { RatePage } from '@/features/reports/rate-page';

export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <RatePage token={token} />;
}

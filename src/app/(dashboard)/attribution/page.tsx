// [CUSTOM — Angkon's fork] Thin route for Ad Attribution.
// All logic/UI lives in src/features/ad-attribution/.
import { Suspense } from 'react';
import { AttributionPage } from '@/features/ad-attribution/attribution-page';

export default function Page() {
  return (
    <Suspense>
      <AttributionPage />
    </Suspense>
  );
}

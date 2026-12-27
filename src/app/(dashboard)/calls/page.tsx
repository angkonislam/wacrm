// [CUSTOM — Angkon's fork] Thin route for Call Centre Lite.
// All logic/UI lives in src/features/call-centre/.
import { Suspense } from "react";
import { CallsPage } from "@/features/call-centre/calls-page";

export default function Page() {
  return (
    <Suspense>
      <CallsPage />
    </Suspense>
  );
}

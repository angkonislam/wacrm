// [CUSTOM — Angkon's fork] Thin route for the Connections hub.
// All logic/UI lives in src/features/connections/.
import { Suspense } from "react";
import { ConnectionsPage } from "@/features/connections/connections-page";

export default function Page() {
  return (
    <Suspense>
      <ConnectionsPage />
    </Suspense>
  );
}

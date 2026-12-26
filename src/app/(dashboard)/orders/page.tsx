// [CUSTOM — Angkon's fork] Thin route for Order Management
// (roadmap #1). All logic/UI lives in src/features/order-management/.
import { Suspense } from "react";
import { OrdersPage } from "@/features/order-management/orders-page";

export default function Page() {
  return (
    <Suspense>
      <OrdersPage />
    </Suspense>
  );
}

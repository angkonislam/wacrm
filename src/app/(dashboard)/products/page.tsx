// [CUSTOM — Angkon's fork] Thin route for Product Catalog
// (roadmap #7). All logic/UI lives in src/features/product-catalog/.
import { Suspense } from "react";
import { ProductsPage } from "@/features/product-catalog/products-page";

export default function Page() {
  return (
    <Suspense>
      <ProductsPage />
    </Suspense>
  );
}

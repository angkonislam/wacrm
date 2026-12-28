// [CUSTOM — Angkon's fork]
// Public branding for signed-out pages (login/signup corner).
// A deployment normally serves ONE company, so when exactly one
// account exists its name/logo are public brand identity (the same
// thing printed on the login page). With multiple accounts there is
// no single brand to show signed-out visitors, so defaults return
// and each user sees their brand after sign-in (sidebar + cache).
// Only brand_name/brand_logo are ever returned — nothing else.

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  EMPTY_BRANDING,
  isMissingBrandingColumns,
} from "@/features/branding/logic";

export const maxDuration = 30;

export async function GET() {
  try {
    const { data, error } = await supabaseAdmin()
      .from("accounts")
      .select("brand_name, brand_logo")
      .limit(2);
    if (error) {
      if (isMissingBrandingColumns(error)) {
        return NextResponse.json({ branding: EMPTY_BRANDING });
      }
      throw error;
    }
    if (!data || data.length !== 1) {
      return NextResponse.json({ branding: EMPTY_BRANDING });
    }
    return NextResponse.json({
      branding: {
        name: (data[0].brand_name as string | null) ?? "",
        logo: (data[0].brand_logo as string | null) ?? "",
      },
    });
  } catch {
    // Login page must never break because of branding.
    return NextResponse.json({ branding: EMPTY_BRANDING });
  }
}

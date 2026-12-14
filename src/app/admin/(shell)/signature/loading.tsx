// src/app/admin/(shell)/signature/loading.tsx

import { LoadingSpinner } from "@/shared/components/LoadingSpinner";
import type React from "react";

/**
 * Email signature route-loading spinner.
 * @returns Loading element.
 */
export default function SignatureLoading(): React.ReactElement {
  return <LoadingSpinner label="signature" className="min-h-[60vh]" />;
}

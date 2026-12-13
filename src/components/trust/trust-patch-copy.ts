export type TrustPatchKind = "id" | "cipc" | "seen";

/** Patch names and one-line meanings, shared by the patch explanation and intros. */
export const TRUST_PATCH_COPY: Record<TrustPatchKind, { name: string; meaning: string }> = {
  id: {
    name: "ID reviewed",
    meaning: "We reviewed the phone, ID and selfie of the person behind the profile.",
  },
  cipc: {
    name: "CIPC registered",
    meaning: "In Business on CIPC's own records, managed by a director or company representative.",
  },
  seen: {
    name: "Viewed by VerifyMzansi",
    meaning:
      "We viewed this business or this specific item. A business badge covers the business only.",
  },
};

"use client";

import { useEffect, useState } from "react";
import { requestJson } from "@/lib/homepage-content";
import { OWNER_PROFILE_API, type OwnerProfile } from "@/lib/owner-profile";

/**
 * Loads the owner profile saved in Studio Settings (#238) for a page editor.
 *
 * @returns `loaded` turns true once the request settles; `profile` is null
 * when none is saved yet or it could not be read, in which case editors keep
 * their own fields editable.
 */
export function useOwnerProfile(): { profile: OwnerProfile | null; loaded: boolean } {
  const [state, setState] = useState<{ profile: OwnerProfile | null; loaded: boolean }>({ profile: null, loaded: false });
  useEffect(() => {
    let active = true;
    void requestJson<{ profile: OwnerProfile | null }>(OWNER_PROFILE_API, { headers: { Accept: "application/json" }, cache: "no-store" })
      .then(({ data }) => { if (active) setState({ profile: data?.profile ?? null, loaded: true }); });
    return () => { active = false; };
  }, []);
  return state;
}

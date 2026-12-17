"use client";
import { Visibility, useTask } from "../../components/shared";
import { api, ok } from "../../lib/api";
import { useState } from "react";
import { ProfilePatch } from "@letmecook/contract";
export default function Settings() {
  const [saved, set] = useState(false),
    t = useTask();
  return (
    <main className="narrow">
      <h1>Profile settings</h1>
      <p>Leave fields blank to keep their current values.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          set(false);
          t.run(async () => {
            const patch = ProfilePatch.parse({
              displayName: f.get("name") || undefined,
              bio: f.has("clearBio") ? null : f.get("bio") || undefined,
              avatarUrl: f.has("clearAvatar")
                ? null
                : f.get("avatar") || undefined,
              listPrivacy: f.get("privacy") || undefined,
            });
            if (!Object.values(patch).some((v) => v !== undefined))
              throw Error("Choose a change to save.");
            await api("/me", ok, patch, "PATCH");
            set(true);
          });
        }}
      >
        <label>
          Display name
          <input name="name" maxLength={60} />
        </label>
        <label>
          Bio
          <textarea name="bio" maxLength={300} />
        </label>
        <label>
          <input type="checkbox" name="clearBio" /> Clear bio
        </label>
        <label>
          Avatar URL
          <input type="url" name="avatar" />
        </label>
        <label>
          <input type="checkbox" name="clearAvatar" /> Remove avatar
        </label>
        <h3>Who can see what you’ve cooked</h3>
        <p className="hint">
          Your Cooked list and your ratings on your public profile.
        </p>
        <Visibility optional />
        <button disabled={t.busy}>Save changes</button>
        {t.notice}
        {saved && <p role="status">Changes saved</p>}
      </form>
      <a href="/claim">Claim your website</a>
    </main>
  );
}

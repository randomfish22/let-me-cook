"use client";
import { useRef, useState } from "react";
import { saveAvatar } from "./photos";

/** Warm kitchen colors for the default avatar, picked by handle so each person keeps theirs. */
const SWATCHES = [
  "#b43519",
  "#235845",
  "#8a5a14",
  "#5b4a8a",
  "#2f6a86",
  "#9a3f62",
];

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    parts.length > 1
      ? parts[0]![0]! + parts[parts.length - 1]![0]!
      : (parts[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

function swatch(key: string) {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return SWATCHES[h % SWATCHES.length]!;
}

/** A round profile photo, or the person's initials on a color when they haven't added one. */
export function Avatar({
  url,
  name,
  handle,
  size = 96,
}: {
  url: string | null | undefined;
  name: string;
  handle: string;
  size?: number;
}) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, fontSize: size * 0.38 };
  if (url && !broken)
    return (
      <img
        className="avatar"
        src={url}
        alt=""
        style={style}
        onError={() => setBroken(true)}
      />
    );
  return (
    <span
      className="avatar"
      aria-hidden
      style={{ ...style, background: swatch(handle) }}
    >
      {initials(name)}
    </span>
  );
}

/** Your own avatar: tap it to pick a new photo. */
export function AvatarEditor({
  url,
  name,
  handle,
  onSaved,
}: {
  url: string | null;
  name: string;
  handle: string;
  onSaved: (url: string | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(file: File | null) {
    setBusy(true);
    setError("");
    try {
      onSaved(await saveAvatar(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save your photo");
    }
    setBusy(false);
  }
  return (
    <div className="avatar-edit">
      <button
        type="button"
        className="avatar-pick"
        disabled={busy}
        aria-label={url ? "Change profile photo" : "Add profile photo"}
        onClick={() => input.current?.click()}
      >
        <Avatar url={url} name={name} handle={handle} />
        <span className="avatar-badge" aria-hidden>
          {busy ? "…" : url ? "✎" : "+"}
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (f) save(f);
        }}
      />
      {url && (
        <button
          type="button"
          className="link-button"
          disabled={busy}
          onClick={() => save(null)}
        >
          Remove photo
        </button>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}

"use client";
import { useRef, useState } from "react";
import {
  API_VERSION,
  MAX_COVER_PHOTOS,
  MAX_PHOTO_BYTES,
  photoUrl,
} from "@letmecook/contract";
import { Failure } from "../lib/api";

/** Shrinks a photo in the browser so uploads stay small and fast. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.82, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>((ok) =>
      canvas.toBlob(ok, "image/jpeg", quality),
    );
    if (blob && blob.size <= MAX_PHOTO_BYTES) return blob;
  }
  throw new Failure("That photo is too large. Try a smaller one.", "too_large");
}

export async function uploadPhoto(file: File): Promise<string> {
  if (!file.type.startsWith("image/"))
    throw new Failure("Choose an image file.", "type");
  const blob = await shrink(file);
  const res = await fetch("/api/" + API_VERSION + "/photos", {
    method: "POST",
    headers: { "Content-Type": blob.type },
    body: blob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Failure(data?.error?.message ?? "Upload failed", "upload");
  return data.id as string;
}

/** Several cover photos. The first one is the card photo. */
export function CoverPhotos({
  value,
  onChange,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState("");
  async function add(files: FileList | null) {
    if (!files?.length) return;
    setError("");
    const room = MAX_COVER_PHOTOS - value.length;
    const picked = Array.from(files).slice(0, room);
    if (files.length > room)
      setError("Up to " + MAX_COVER_PHOTOS + " cover photos.");
    setBusy(picked.length);
    let ids = value;
    for (const f of picked) {
      try {
        ids = [...ids, await uploadPhoto(f)];
        onChange(ids);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Upload failed");
      }
      setBusy((n) => n - 1);
    }
  }
  const move = (i: number, by: number) => {
    const next = [...value];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    onChange(next);
  };
  return (
    <section className="photos">
      <h2>
        Cover photos <small>optional</small>
      </h2>
      <p className="hint">
        Your own photos only. The first one shows on recipe cards.
      </p>
      <div className="photo-grid">
        {value.map((id, i) => (
          <figure key={id}>
            <img src={photoUrl(id)} alt={"Cover photo " + (i + 1)} />
            {i === 0 && <span className="badge">Cover</span>}
            <div className="photo-tools">
              {i > 0 && (
                <button
                  type="button"
                  aria-label={"Move photo " + (i + 1) + " earlier"}
                  onClick={() => move(i, -1)}
                >
                  ←
                </button>
              )}
              {i < value.length - 1 && (
                <button
                  type="button"
                  aria-label={"Move photo " + (i + 1) + " later"}
                  onClick={() => move(i, 1)}
                >
                  →
                </button>
              )}
              <button
                type="button"
                aria-label={"Remove photo " + (i + 1)}
                onClick={() => onChange(value.filter((x) => x !== id))}
              >
                ×
              </button>
            </div>
          </figure>
        ))}
        {Array.from({ length: busy }, (_, i) => (
          <figure key={"busy" + i} className="photo-busy" role="status">
            Uploading…
          </figure>
        ))}
        {value.length + busy < MAX_COVER_PHOTOS && (
          <button
            type="button"
            className="photo-add"
            onClick={() => input.current?.click()}
          >
            + Add photos
          </button>
        )}
      </div>
      <input
        ref={input}
        hidden
        type="file"
        accept="image/*"
        multiple
        onChange={(e) => {
          add(e.target.files);
          e.target.value = "";
        }}
      />
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

/** One optional photo for a step. */
export function StepPhoto({
  step,
  value,
  onChange,
}: {
  step: number;
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="step-photo">
      {value ? (
        <figure>
          <img src={photoUrl(value)} alt={"Step " + step + " photo"} />
          <button
            type="button"
            aria-label={"Remove step " + step + " photo"}
            onClick={() => onChange(null)}
          >
            ×
          </button>
        </figure>
      ) : (
        <button
          type="button"
          className="photo-add small"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          {busy ? "Uploading…" : "+ Photo"}
        </button>
      )}
      <input
        ref={input}
        hidden
        type="file"
        accept="image/*"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setBusy(true);
          setError("");
          try {
            onChange(await uploadPhoto(file));
          } catch (err) {
            setError(err instanceof Error ? err.message : "Upload failed");
          }
          setBusy(false);
        }}
      />
      {error && <small role="alert">{error}</small>}
    </div>
  );
}

/** Crops the middle square of a photo to 512px so profile photos stay small and round cleanly. */
async function squareCrop(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const out = Math.min(512, side);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = out;
  canvas
    .getContext("2d")!
    .drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      out,
      out,
    );
  const blob = await new Promise<Blob | null>((ok) =>
    canvas.toBlob(ok, "image/jpeg", 0.85),
  );
  if (!blob || blob.size > MAX_PHOTO_BYTES)
    throw new Failure(
      "That photo is too large. Try a smaller one.",
      "too_large",
    );
  return blob;
}

/** Sets (file) or removes (null) the signed-in user's profile photo. Returns the new avatar URL. */
export async function saveAvatar(file: File | null): Promise<string | null> {
  if (file && !file.type.startsWith("image/"))
    throw new Failure("Choose an image file.", "type");
  const blob = file && (await squareCrop(file));
  const res = await fetch("/api/" + API_VERSION + "/me/avatar", {
    method: file ? "PUT" : "DELETE",
    ...(blob && { headers: { "Content-Type": blob.type }, body: blob }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new Failure(
      data?.error?.message ?? "Couldn’t save your photo",
      "upload",
    );
  return data.avatarUrl ?? null;
}

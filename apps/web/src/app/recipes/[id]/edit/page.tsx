"use client";
import { useParams } from "next/navigation";
import { RecipeDetail } from "@letmecook/contract";
import { Load } from "../../../../components/shared";
import { Editor } from "../../../../components/editor";
export default function Edit() {
  const { id } = useParams<{ id: string }>();
  return (
    <main className="editor">
      <h1>Edit recipe</h1>
      <Load path={"/recipes/" + id} schema={RecipeDetail}>
        {(r) => (
          <Editor
            initial={r}
            id={id}
            allowPhotos={r.sourceType === "original"}
          />
        )}
      </Load>
    </main>
  );
}

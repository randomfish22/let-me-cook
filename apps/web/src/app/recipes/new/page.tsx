import { Editor } from "../../../components/editor";
export default function Write() {
  return (
    <main className="editor">
      <h1>Write a recipe</h1>
      <p>
        Have a link? <a href="/import">Import it</a>
      </p>
      <Editor />
    </main>
  );
}

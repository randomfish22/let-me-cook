import { redirect } from "next/navigation";
export default async function List({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect("/profile?tab=lists&list=" + encodeURIComponent(id));
}

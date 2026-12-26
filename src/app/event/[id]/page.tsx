import { Organiser } from "@/components/Organiser";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Organiser id={(await params).id} />;
}

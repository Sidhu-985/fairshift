import { JudgeScreen } from "@/components/JudgeScreen";
export default async function Page({ params }: { params: Promise<{ id: string; judgeId: string }> }) {
  return <JudgeScreen {...await params} />;
}

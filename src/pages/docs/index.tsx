import { DocSidebar } from "@/components/docs/docSidebar";

export default function DocsEmptyPage() {
  return (
    <section className="h-full overflow-y-auto bg-background">
      <DocSidebar embedded />
    </section>
  );
}

import { AddPropertyForm } from "@/components/add-property-form";

import { PageHeader } from "@/components/page-header";
export default function NewPropertyPage() {
  return (
    <div className="space-y-10">
      <PageHeader title="Add property" subtitle="Add a new rental property to track" back={{ href: "/dashboard/properties", label: "Back to properties" }} />
      <AddPropertyForm />
    </div>
  );
}

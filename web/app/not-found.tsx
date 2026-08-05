import Link from "next/link";

import { Card } from "@/components/Card";

export default function NotFound() {
  return (
    <Card className="p-8">
      <h1 className="text-title font-semibold text-ink">Not found</h1>
      <p className="mt-2 max-w-prose text-body text-muted">
        There is no page here. If you followed an entity link, the identifier may
        not exist in <code className="text-caption">dim_entidad</code> — there is
        no entity search endpoint, so entities are reachable only from the
        rankings.
      </p>
      <Link
        href="/ejecucion"
        className="mt-5 inline-block rounded-control bg-brand-700 px-4 py-2 text-body font-medium text-white hover:bg-brand-800"
      >
        Go to the execution ranking
      </Link>
    </Card>
  );
}

import * as React from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface MetricItem {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}

const INITIAL_METRICS: readonly MetricItem[] = [
  { id: "views", label: "Live Previews", count: 12 },
  { id: "checks", label: "Checks Passed", count: 8 },
  { id: "versions", label: "Saved Versions", count: 3 },
];

export default function App() {
  const [metrics, setMetrics] = React.useState<readonly MetricItem[]>(INITIAL_METRICS);

  const increment = (id: string) => {
    setMetrics((prev) =>
      prev.map((item) => (item.id === id ? { ...item, count: item.count + 1 } : item)),
    );
  };

  const reset = () => {
    setMetrics(INITIAL_METRICS);
  };

  const total = metrics.reduce((sum, item) => sum + item.count, 0);

  return (
    <main className="min-h-screen w-full bg-background text-foreground p-4 sm:p-6">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Arti React 19 Starter</CardTitle>
            <CardDescription>
              Responsive layout built with Tailwind v4 semantic tokens and built-in shadcn/ui
              components.
            </CardDescription>
          </CardHeader>

          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {metrics.map((item) => (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4"
              >
                <div>
                  <p className="text-xs font-medium text-muted-foreground">{item.label}</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">{item.count}</p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  onClick={() => increment(item.id)}
                >
                  +1 {item.label.split(" ")[0]}
                </Button>
              </div>
            ))}
          </CardContent>

          <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <span className="text-sm text-muted-foreground">
              Total events: <strong className="text-foreground tabular-nums">{total}</strong>
            </span>
            <Button variant="outline" size="sm" onClick={reset}>
              Reset
            </Button>
          </CardFooter>
        </Card>
      </div>
    </main>
  );
}

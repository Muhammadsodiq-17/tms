$ErrorActionPreference = "Stop"

function Edit-Once($file, $old, $new) {
  $path = (Resolve-Path -LiteralPath $file).Path
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  $text = [IO.File]::ReadAllText($path, $utf8)
  $nl = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
  $old = $old -replace "\r?\n", $nl
  $new = $new -replace "\r?\n", $nl
  if ($text.Contains($new)) { Write-Host "Already applied: $file"; return }
  $count = ([regex]::Matches($text, [regex]::Escape($old))).Count
  if ($count -ne 1) { throw "Expected 1 match in $file, found $count" }
  [IO.File]::WriteAllText($path, $text.Replace($old, $new), $utf8)
  Write-Host "Applied: $file"
}

$orders = "src\app\(app)\orders\page.tsx"

Edit-Once $orders 'import { orderMessages } from "@/lib/i18n/order-messages";' @'
import { orderMessages } from "@/lib/i18n/order-messages";
import { Fab } from "@/components/ui/fab";
'@

Edit-Once $orders @'
        <Link
          href="/orders/new"
          data-testid="orders-add"
          aria-label={o["orders.add"]}
          title={o["orders.add"]}
          className="fixed bottom-6 right-6 z-30 grid h-14 w-14 place-items-center rounded-full bg-accent text-3xl font-bold text-accent-ink shadow-lg hover:brightness-95"
        >
          <span aria-hidden="true">+</span>
        </Link>
'@ @'
        <Fab href="/orders/new" label={o["orders.add"]} testId="orders-add" />
'@

Edit-Once "e2e\shell.spec.ts" @'
    await expect(help.getByRole("listitem")).toHaveCount(2);
  });
'@ @'
    await expect(help.getByRole("listitem")).toHaveCount(2);
  });

  test("keeps the floating add button above the bottom nav", async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context, baseURL);
    expect((await page.request.post("/api/tour", { data: { action: "dismiss" } })).ok()).toBe(true);
    // This tab renders the list even without orders, so the button is there.
    await page.goto("/orders?type=INTERNATIONAL");

    const fab = page.getByTestId("orders-add");
    await expect(fab).toHaveCount(1);
    const button = await fab.boundingBox();
    const nav = await page.getByTestId("bottom-nav").boundingBox();
    if (button === null || nav === null) throw new Error("missing layout box");
    expect(button.y + button.height).toBeLessThanOrEqual(nav.y);

    await fab.click();
    await expect(page).toHaveURL(/\/orders\/new$/);
  });
'@

import { CommandPage } from "../command-page";

export const metadata = { title: "Senate command", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Senate command: the situation room fixed to the senate ballot. */
export default async function Page() {
  return <CommandPage race="SENATE" path="/room/senate" />;
}

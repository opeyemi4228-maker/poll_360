import { CommandPage } from "../command-page";

export const metadata = { title: "Presidential command", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Presidential command: the situation room fixed to the presidential ballot. */
export default async function Page() {
  return <CommandPage race="PRESIDENTIAL" path="/room/presidential" />;
}

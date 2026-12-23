import { CommandPage } from "../command-page";

export const metadata = { title: "Representatives command", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Representatives command: the situation room fixed to the House of Representatives ballot. */
export default async function Page() {
  return <CommandPage race="REPRESENTATIVES" path="/room/representatives" />;
}

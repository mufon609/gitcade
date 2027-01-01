import { getServerSession } from "next-auth";
import { authOptions } from "./auth";

/** The signed-in user's id, if there is one. */
export async function viewerId(): Promise<string | undefined> {
  const session = await getServerSession(authOptions);
  return (session?.user as { id?: string } | undefined)?.id;
}

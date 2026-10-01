import { notesFeedResponse } from "~/lib/feeds";

export async function GET() {
	return notesFeedResponse("atom");
}

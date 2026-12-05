// shared by the server render and the browser, so keep it dependency free

export const IVY_TIMEZONE = "Europe/London";

export function clockTime(timeZone = IVY_TIMEZONE, now = new Date()): string {
	return now.toLocaleTimeString("en-GB", {
		timeZone,
		hour: "2-digit",
		minute: "2-digit",
	});
}

export function isBirthday(timeZone = IVY_TIMEZONE, now = new Date()): boolean {
	const parts = new Intl.DateTimeFormat("en-GB", {
		timeZone,
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(now);
	const month = parts.find((p) => p.type === "month")?.value;
	const day = parts.find((p) => p.type === "day")?.value;
	return month === "10" && day === "16";
}

// "just now", "5m ago", "3h ago", "2d ago", then a plain date
export function ago(date: Date | string | number, now = Date.now()): string {
	const then = new Date(date).getTime();
	const seconds = Math.max(0, Math.round((now - then) / 1000));
	if (seconds < 60) return "just now";
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.floor(hours / 24);
	if (days < 30) return `${days}d ago`;
	return new Date(then).toLocaleDateString("en-CA");
}

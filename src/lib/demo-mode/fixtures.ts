/* eslint-disable no-restricted-syntax -- synthetic Demo Mode fixture data */
export interface DemoProfile {
	id: string;
	name: string;
	age: number;
	distanceLabel: string;
	headline: string;
	about: string;
	online: boolean;
	avatarSvg: string;
	accent: string;
	tags: string[];
}

export interface DemoMessage {
	id: string;
	outgoing: boolean;
	text: string;
	time: string;
}

export interface DemoConversation {
	profileId: string;
	unread: number;
	messages: DemoMessage[];
}

export interface DemoLocation {
	id: string;
	label: string;
	coordinates: string;
	favorite: boolean;
}

function makeAvatar(initials: string, bg: string, fg: string): string {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="28" fill="${bg}"/><circle cx="48" cy="36" r="16" fill="${fg}" fill-opacity="0.22"/><text x="48" y="57" text-anchor="middle" font-family="system-ui,sans-serif" font-size="30" font-weight="700" fill="${fg}">${initials}</text></svg>`;
	return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const INITIAL_DEMO_PROFILES: readonly DemoProfile[] = [
	{
		id: "sample-p1",
		name: "Arjun (Sample)",
		age: 26,
		distanceLabel: "1.2 km",
		headline: "Coffee, trails & weekend cycling",
		about: "Synthetic demonstration profile used only inside Demo Mode.",
		online: true,
		avatarSvg: makeAvatar("AR", "#253046", "#ffd166"),
		accent: "#ffd166",
		tags: ["Coffee", "Cycling", "Music"],
	},
	{
		id: "sample-p2",
		name: "Kabir (Sample)",
		age: 29,
		distanceLabel: "2.4 km",
		headline: "Design nerd & late-night reader",
		about: "Synthetic demonstration profile with no live account link.",
		online: true,
		avatarSvg: makeAvatar("KB", "#2f243a", "#9bf6ff"),
		accent: "#9bf6ff",
		tags: ["Design", "Books", "Art"],
	},
	{
		id: "sample-p3",
		name: "Rohan (Sample)",
		age: 24,
		distanceLabel: "3.1 km",
		headline: "Gym mornings, ramen evenings",
		about: "Fictional sample card for previewing grid density and themes.",
		online: false,
		avatarSvg: makeAvatar("RH", "#1f3a34", "#caffbf"),
		accent: "#caffbf",
		tags: ["Fitness", "Food"],
	},
	{
		id: "sample-p4",
		name: "Dev (Sample)",
		age: 31,
		distanceLabel: "4.0 km",
		headline: "Photography & city walks",
		about: "Offline fixture profile — never sends messages to any server.",
		online: true,
		avatarSvg: makeAvatar("DV", "#3d2c2e", "#ffadad"),
		accent: "#ffadad",
		tags: ["Photo", "Walks", "Cinema"],
	},
	{
		id: "sample-p5",
		name: "Neel (Sample)",
		age: 27,
		distanceLabel: "5.3 km",
		headline: "Open-source tinkerer",
		about: "Created purely for offline UI and navigation previews.",
		online: false,
		avatarSvg: makeAvatar("NL", "#22333b", "#bdb2ff"),
		accent: "#bdb2ff",
		tags: ["Tech", "Linux", "Tea"],
	},
	{
		id: "sample-p6",
		name: "Vikram (Sample)",
		age: 28,
		distanceLabel: "6.8 km",
		headline: "Cooking experiments & indie rock",
		about: "Synthetic sample profile stored only in temporary memory.",
		online: true,
		avatarSvg: makeAvatar("VK", "#3a3321", "#fdffb6"),
		accent: "#fdffb6",
		tags: ["Cooking", "Indie", "Travel"],
	},
];

export const INITIAL_DEMO_CONVERSATIONS: readonly DemoConversation[] = [
	{
		profileId: "sample-p1",
		unread: 1,
		messages: [
			{
				id: "dm-1",
				outgoing: false,
				text: "Welcome to Demo Mode! Messages here stay strictly on-device.",
				time: "10:12",
			},
			{
				id: "dm-2",
				outgoing: true,
				text: "Nice! Testing the chat layout and Saved Phrases preview.",
				time: "10:13",
			},
			{
				id: "dm-3",
				outgoing: false,
				text: "No real account or network request is ever used here.",
				time: "10:14",
			},
		],
	},
	{
		profileId: "sample-p2",
		unread: 0,
		messages: [
			{
				id: "dm-4",
				outgoing: false,
				text: "Try switching grid columns or card density in Preview UI!",
				time: "09:40",
			},
		],
	},
	{
		profileId: "sample-p4",
		unread: 2,
		messages: [
			{
				id: "dm-5",
				outgoing: false,
				text: "Sample conversation showing unread badge behavior.",
				time: "Yesterday",
			},
		],
	},
];

export const INITIAL_DEMO_PHRASES: readonly string[] = [
	"Hey! How is your day going?",
	"Coffee sometime this weekend?",
	"Nice to meet you!",
	"Where are you from?",
	"This is a sample phrase 👋",
];

export const INITIAL_DEMO_LOCATIONS: readonly DemoLocation[] = [
	{
		id: "dloc-1",
		label: "Central Park (Sample)",
		coordinates: "0.0000° N, 0.0000° E",
		favorite: true,
	},
	{
		id: "dloc-2",
		label: "Tech Hub (Sample)",
		coordinates: "0.0100° N, 0.0100° E",
		favorite: false,
	},
	{
		id: "dloc-3",
		label: "Waterfront Promenade (Sample)",
		coordinates: "0.0200° N, 0.0050° E",
		favorite: false,
	},
];

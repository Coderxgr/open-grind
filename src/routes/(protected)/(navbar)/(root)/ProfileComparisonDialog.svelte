<script lang="ts">
	import XIcon from "phosphor-svelte/lib/XIcon";

	import { comparisonStore } from "#lib/browse/phase03/comparison.svelte.ts";
	import DisplayName from "#lib/components/profile/DisplayName.svelte";
	import DistanceFormatted from "#lib/components/profile/DistanceFormatted.svelte";
	import UserAvatar from "#lib/components/profile/UserAvatar.svelte";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { now } from "#lib/util/clock.ts";
</script>

<AlertDialog.Root bind:open={comparisonStore.open}>
	<AlertDialog.Content class="max-w-2xl">
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("browse.comparison.title")}
			</AlertDialog.Title>
		</AlertDialog.Header>

		{#if !comparisonStore.canOpen}
			<p class="py-4 text-center text-sm text-muted-foreground">
				{t("browse.comparison.needTwo")}
			</p>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full min-w-80 border-collapse text-sm">
					<thead>
						<tr class="border-b border-border">
							<th
								class="p-2 text-start text-xs font-medium text-muted-foreground"
							>
								&nbsp;
							</th>
							{#each comparisonStore.profiles as profile (profile.id)}
								<th class="p-2 text-center align-top">
									<div
										class="flex flex-col items-center gap-1.5"
									>
										<div
											class="relative size-14 overflow-hidden rounded-xl bg-stone-700"
										>
											<UserAvatar
												mediaHash={profile.mediaHash}
												size="md"
												class="size-full"
											/>
										</div>
										<span
											class="max-w-24 truncate text-xs font-semibold"
										>
											<DisplayName
												name={profile.displayName}
											/>
										</span>
										<Button
											type="button"
											size="icon-sm"
											variant="ghost"
											aria-label={t(
												"browse.comparison.remove",
											)}
											onclick={() =>
												comparisonStore.remove(
													profile.id,
												)}
										>
											<XIcon class="size-3.5" />
										</Button>
									</div>
								</th>
							{/each}
						</tr>
					</thead>
					<tbody class="divide-y divide-border">
						<tr>
							<td class="p-2 text-xs text-muted-foreground">
								{t("browse.comparison.fieldAge")}
							</td>
							{#each comparisonStore.profiles as profile (profile.id)}
								<td class="p-2 text-center text-xs">
									{profile.age ??
										t("browse.comparison.notAvailable")}
								</td>
							{/each}
						</tr>
						<tr>
							<td class="p-2 text-xs text-muted-foreground">
								{t("browse.comparison.fieldDistance")}
							</td>
							{#each comparisonStore.profiles as profile (profile.id)}
								<td class="p-2 text-center text-xs">
									{#if profile.distance !== null}
										<DistanceFormatted
											distance={profile.distance}
										/>
									{:else}
										{t("browse.comparison.notAvailable")}
									{/if}
								</td>
							{/each}
						</tr>
						<tr>
							<td class="p-2 text-xs text-muted-foreground">
								{t("browse.comparison.fieldStatus")}
							</td>
							{#each comparisonStore.profiles as profile (profile.id)}
								<td class="p-2 text-center text-xs">
									{profile.onlineUntil !== null &&
									profile.onlineUntil > now()
										? t("browse.comparison.online")
										: t("browse.comparison.offline")}
								</td>
							{/each}
						</tr>
						<tr>
							<td class="p-2 text-xs text-muted-foreground">
								{t("browse.comparison.fieldRightNow")}
							</td>
							{#each comparisonStore.profiles as profile (profile.id)}
								<td class="p-2 text-center text-xs">
									{profile.rightNow !== "NOT_ACTIVE"
										? t("browse.comparison.yes")
										: t("browse.comparison.no")}
								</td>
							{/each}
						</tr>
						<tr>
							<td class="p-2 text-xs text-muted-foreground">
								{t("browse.comparison.fieldFavorite")}
							</td>
							{#each comparisonStore.profiles as profile (profile.id)}
								<td class="p-2 text-center text-xs">
									{profile.isFavorite
										? t("browse.comparison.yes")
										: t("browse.comparison.no")}
								</td>
							{/each}
						</tr>
						<tr>
							<td class="p-2 text-xs text-muted-foreground">
								{t("browse.comparison.fieldChatted")}
							</td>
							{#each comparisonStore.profiles as profile (profile.id)}
								<td class="p-2 text-center text-xs">
									{profile.hadRecentChat
										? t("browse.comparison.yes")
										: t("browse.comparison.no")}
								</td>
							{/each}
						</tr>
					</tbody>
				</table>
			</div>
		{/if}

		<AlertDialog.Footer>
			<Button
				type="button"
				variant="outline"
				onclick={() => comparisonStore.clear()}
			>
				{t("browse.comparison.clear")}
			</Button>
			<AlertDialog.Cancel>
				{t("browse.comparison.close")}
			</AlertDialog.Cancel>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

/** A profile switch must not reassign an outing that is already underway. */
export function getAdventureJourneyDogId(
  adventure: { dogId?: string; selectedDogIds?: string[] },
  fallbackDogId: string,
): string {
  return adventure.dogId || adventure.selectedDogIds?.[0] || fallbackDogId
}

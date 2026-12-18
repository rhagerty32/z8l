/** Linear's own new-issue screen, opened in the Linear app. Title and description are already filled in. */
export function linearNewIssueUrl(input: {
  urlKey: string;
  teamKey: string;
  title: string;
  description: string;
}): string {
  const teamKey = encodeURIComponent(input.teamKey.trim());
  const urlKey = input.urlKey.trim();
  const path = urlKey
    ? `${encodeURIComponent(urlKey)}/team/${teamKey}/new`
    : `team/${teamKey}/new`;
  const params = new URLSearchParams();
  params.set("title", input.title.trim().slice(0, 200));
  params.set("description", input.description.trim().slice(0, 8000));
  return `linear://linear.app/${path}?${params.toString()}`;
}

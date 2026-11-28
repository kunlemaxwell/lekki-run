// Which copy of the game this is. Change these to suit your copy.
export const EDITION = {
  id: "template",
  name: "Lekki Run",
  groupMax: 4,
  usageDefault: 20000,
  cars: [
    "audi",
    "lambo",
    "prado",
    "lexus",
    "suv",
    "pickup"
  ],
  installUrl: "",
  topics: true
};
// id: a name for this copy · groupMax: most players in a group link made from the game page (2 to 40)
// usageDefault: daily request limit until you change it in the admin site (Daily usage)
// cars: car ids this copy offers (null = all in public/hifi/cars.js) · installUrl: shown when the day's capacity is used up
// topics: load the topic packs (src/packs.js) into the admin store the first time it starts

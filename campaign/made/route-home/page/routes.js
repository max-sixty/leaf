export const routes = [
  {
    id: 'canal', name: 'Canal Greenway', color: '#087c50', km: 9.0, minutes: 33,
    hills: 34, traffic: 1.8, signals: 7, lighting: 82,
    d: 'M86 352 H178 Q196 352 196 334 V271 Q196 244 220 244 H485 Q504 244 504 225 V194 Q504 178 522 178 H626 Q646 178 646 157 V126 Q646 105 665 105 H700',
    description: 'A moderate climb and a mostly lit ride along the river, with a few short stretches on busier streets.',
    streets: ['Foundry Lane', 'Copper Street', 'Lock Road & Lock Bridge', 'Heron Quay', 'Alder Street', 'Juniper Court'],
  },
  {
    id: 'market', name: 'Market Direct', color: '#ae4f38', km: 8.8, minutes: 34,
    hills: 59, traffic: 3.5, signals: 11, lighting: 100,
    d: 'M86 352 V295 Q86 279 104 279 H136 Q150 279 150 262 V153 Q150 132 172 132 H553 Q572 132 572 118 Q572 105 590 105 H700',
    description: 'The shortest route and lit end to end. Market Avenue brings the most traffic and the most signals.',
    streets: ['Foundry Lane', 'Mill Street', 'Market Avenue & Market Bridge', 'Ash Street', 'Juniper Court'],
  },
  {
    id: 'hill', name: 'Briar Hill', color: '#7153a4', km: 9.2, minutes: 37,
    hills: 110, traffic: 0.6, signals: 4, lighting: 65,
    d: 'M86 352 V295 Q86 279 69 279 H57 Q42 279 42 264 V97 Q42 74 65 74 H274 Q294 74 294 96 V114 Q294 132 313 132 H516 Q534 132 534 114 V81 Q534 65 552 65 H665 Q680 65 680 82 V91 Q680 105 700 105',
    description: 'The quietest route with the fewest signals. Expect a sustained climb up Briar Hill.',
    streets: ['Foundry Lane', 'Briar Rise', 'Hillcrest Road', 'Market Bridge', 'Orchard Road', 'Juniper Court'],
  },
  {
    id: 'park', name: 'Meadow Loop', color: '#257f9c', km: 9.4, minutes: 36,
    hills: 16, traffic: 0.9, signals: 9, lighting: 52,
    d: 'M86 352 V389 Q86 406 104 406 H247 Q270 406 270 383 V375 Q270 354 291 354 H348 Q369 354 369 377 V391 Q369 408 390 408 H718 Q744 408 744 383 V124 Q744 105 726 105 H700',
    description: 'The flattest ride through South Meadow. The park stretch has the least street lighting of the five options.',
    streets: ['Foundry Lane', 'Meadow Road', 'Willow Bridge', 'Meadow Drive', 'Rook Lane', 'Juniper Court'],
  },
  {
    id: 'lantern', name: 'Lantern Way', color: '#a36a12', km: 9.1, minutes: 35,
    hills: 71, traffic: 3.2, signals: 5, lighting: 97,
    d: 'M86 352 H248 Q265 352 291 354 H348 Q369 354 391 354 H466 Q484 354 484 334 V310 Q484 291 504 291 H574 Q595 291 595 271 V211 Q595 193 613 193 H674 Q699 193 699 170 V105',
    description: 'Nearly continuous lighting with five signals. The trade-off is a longer stretch on busy roads.',
    streets: ['Foundry Lane', 'Willow Bridge', 'Weir Street', 'Lantern Avenue', 'Beacon Road', 'Juniper Court'],
  },
];

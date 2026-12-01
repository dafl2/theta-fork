# Glossary: Danish → English

**Status: first draft (2026-09-25), written without review so the overnight
conversion had something to hold to.** Terms marked ⚠ were judgement calls.
Read those first, and change the English here and in the messages that use it.

The English is **British**: *organise*, *colour*, *cancelled*, *programme*
(but *program* for software), *favourite*. Dates are `en-GB`: *12 September
2026*, 24-hour clock.

## Voice

- **Match the Danish tone: plain, warm and short.** The Danish says *du*, so
  the English uses *you* and not "the user". Don't make it more formal than
  the Danish is.
- **Use sentence case for everything**: buttons, headings, menu items and page
  titles. Write *Create group*, not *Create Group*.
- **Put the verb first on buttons**, as the Danish does: *Opret gruppe* →
  *Create group*, *Gem* → *Save*.
- **Don't translate the product name.** *Theta* is always *Theta*.
- **Don't translate group names, people's names or anything a member wrote.**
  That's content, and it stays out of scope.

## Core nouns

| Danish | English | Notes |
|---|---|---|
| gruppe / grupper | group / groups | |
| undergruppe | subgroup | |
| overgruppe | parent group | |
| fællesskab | community | |
| nabofællesskab | neighbourhood community | ⚠ used in group names, which stay as written |
| opslag | post | noun. *Et opslag* is one post and *opslag* (plural) is posts. |
| kommentar | comment | |
| svar | reply | *svar* as a verb is *reply* |
| besked / beskeder | message / messages | the DM inbox is **Messages** |
| samtale | conversation | |
| begivenhed | event | |
| tilmelding | sign-up | *tilmeld dig* is *sign up*. Use *RSVP* only where the Danish says *deltager / deltager ikke* |
| deltager | attendee | on events; *participant* in conversations |
| afstemning | poll | |
| stemme (n.) / stem (v.) | vote | |
| dokument / dokumenter | document / documents | |
| mappe | folder | |
| fil / vedhæftning | file / attachment | |
| notifikation | notification | |
| feed | feed | |
| profil | profile | |
| konto | account | |
| medlem / medlemmer | member / members | |
| medlemskab | membership | |
| følger (n.) | follower | *følg* is *follow* |
| administrator / admin | admin | always *admin*. It's shorter and it's what the UI shows |
| moderator | moderator | |
| regel / regler | rule / rules | *gruppens regler* is *group rules* |
| anmeldelse / anmeld | report / report | the moderation report, not a review |
| afgørelse / afgørelser | decision / decisions | ⚠ a moderation decision on a report. *Ruling* is too legal |
| anmodning (om adgang) | request (to join) | *Anmod om adgang* is *Request to join* |
| invitation | invitation | *inviter* is *invite* |
| efter invitation | by invitation | an event setting (2026-10-30): an RSVP needs the organisers' approval unless the e-mail is on the invite list. *Anmod om at deltage* is *Request to attend* |
| arrangørerne | the organisers | who answers an attendance request — never a named editor |
| verificering / verificeret | verification / verified | MitID. Don't translate *MitID* |
| offentlig / privat / hemmelig | public / private / secret | group visibility |
| favorit | favourite | British spelling |
| Hjælperen | the Assistant | ⚠ the group bot's default name. It's a name when it appears on its own, so keep *Hjælperen* when the group named its bot that |
| kanal | channel | push / email / in-app notification channels |
| udseende | appearance | the settings page |
| indstillinger | settings | |
| eksperimentelt | experimental | |
| privatliv | privacy | |
| privatlivspolitik | privacy policy | |
| søg | search | |
| udforsk | explore | |
| skabelon | template | |
| referat | minutes | meeting minutes |
| kladde | draft | |
| massepost | broadcast | the parent group's post sent to its subgroups: *Send broadcast*, *Broadcast from …* |

## Common verbs and buttons

| Danish | English |
|---|---|
| Gem | Save |
| Annuller | Cancel |
| Slet | Delete |
| Fjern | Remove |
| Rediger | Edit |
| Luk | Close |
| Send | Send |
| Opret | Create |
| Tilføj | Add |
| Skjul / Vis | Hide / Show |
| Vis flere / Vis mere | Show more |
| Prøv igen | Try again |
| Fortsæt | Continue |
| Tilbage | Back |
| Del | Share |
| Kopier link | Copy link |
| Kopieret | Copied |
| Forlad (gruppen) | Leave (group) |
| Bliv medlem | Join |
| Log ind / Log ud | Sign in / Sign out ⚠ *Log in* is fine too, but pick one; this app uses *Sign in* |
| Opret konto | Create account |
| Glemt adgangskode | Forgot password |
| adgangskode | password |
| Upload | Upload |
| Hent | Download (a file) / Load (data) |
| Indlæser… / Henter… | Loading… |
| Omdøb | Rename |
| Flyt | Move |
| Svar | Reply |
| Reager | React |
| Afspil | Play |

## Recurring phrases

| Danish | English |
|---|---|
| Noget gik galt | Something went wrong |
| … kunne ikke gemmes | Couldn't save … |
| Du skal være logget ind | You need to sign in |
| Du har ikke adgang til dette | You don't have access to this |
| Blev ikke fundet / findes ikke | Not found / doesn't exist |
| Ingen … endnu | No … yet |
| for X minutter siden | X minutes ago |
| i går / i dag / i morgen | yesterday / today / tomorrow |
| Spring til indhold | Skip to content |

## Grammar traps

- **Plurals are functions** in the messages modules. English plurals don't
  always follow the Danish ones: *1 medlem / 2 medlemmer* becomes *1 member /
  2 members*, and *0* takes the plural in both languages.
- **Don't build a sentence out of pieces.** Danish word order won't survive
  translation. Turn `"Du har " + n + " nye beskeder"` into one message
  function: `newMessages: (n) => …`.
- **Some Danish is ambiguous.** *Svar* can be a noun or a verb, and *Del* can
  be *share* or *part*. Read the component before you translate.

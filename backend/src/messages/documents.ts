import { defineMessages } from "../lib/i18n.ts";

/** A group's documents and folders. */
export default defineMessages({
  da: {
    folderIdFormat: "folderId skal være et id eller tomt.",
    folderNotInGroup: "Mappen findes ikke i denne gruppe.",
    unknownFolder: "Ukendt mappe.",
    uploadedElsewhere: "Filen blev uploadet til et andet sted og kan ikke bruges her.",
    onlyModeratorsFolders: "Kun gruppens moderatorer og administratorer kan ændre mapperne.",
    folderNameTakenNamed: (name: string) => `Gruppen har allerede en mappe der hedder "${name}".`,
    folderNameTaken: "Gruppen har allerede en mappe med det navn.",
    memberToUpload: "Du skal være medlem af gruppen for at lægge filer op.",
    onlyModeratorsUpload:
      "I denne gruppe er det kun moderatorer og administratorer, der kan lægge filer op.",
    cannotChangeFile: "Du kan ikke ændre denne fil.",
    cannotRemoveFile: "Du kan ikke fjerne denne fil.",
    nothingToChange: "Angiv mindst ét felt at ændre.",
    alreadyFiled: "Filen ligger allerede i gruppens dokumenter.",
  },
  en: {
    folderIdFormat: "folderId must be an id or empty.",
    folderNotInGroup: "The folder doesn't exist in this group.",
    unknownFolder: "Unknown folder.",
    uploadedElsewhere: "The file was uploaded somewhere else and can't be used here.",
    onlyModeratorsFolders: "Only the group's moderators and admins can change the folders.",
    folderNameTakenNamed: (name) => `The group already has a folder called "${name}".`,
    folderNameTaken: "The group already has a folder with that name.",
    memberToUpload: "You need to be a member of the group to upload files.",
    onlyModeratorsUpload:
      "In this group, only moderators and admins can upload files.",
    cannotChangeFile: "You can't change this file.",
    cannotRemoveFile: "You can't remove this file.",
    nothingToChange: "Provide at least one field to change.",
    alreadyFiled: "The file is already in the group's documents.",
  },
  kl: {
    folderIdFormat: "folderId id-iussaaq imaluunniit imaqassanngilaq.",
    folderNotInGroup: "Mappi eqimattami uani piunngilaq.",
    unknownFolder: "Mappi ilisimaneqanngitsoq.",
    uploadedElsewhere: "Fili allamut ilineqarpoq, maanilu atorneqarsinnaanngilaq.",
    onlyModeratorsFolders: "Eqimattap nakkutilliisuisa aqutsisuisalu kisimik mappit allanngortissinnaavaat.",
    folderNameTakenNamed: (name) => `Mappi "${name}" eqimattani pigineqareerpoq.`,
    folderNameTaken: "Mappi taamatut atilik eqimattani pioreerpoq.",
    memberToUpload: "Filinik ilisiniaruit eqimattamut ilaasortaasariaqarputit.",
    onlyModeratorsUpload:
      "Eqimattami uani nakkutilliisut aqutsisullu kisimik filinik ilisisinnaapput.",
    cannotChangeFile: "Fili una allanngortissinnaanngilat.",
    cannotRemoveFile: "Fili una peersinnaanngilat.",
    nothingToChange: "Immersugassaq allanngortitassaq minnerpaamik ataaseq taaguk.",
    alreadyFiled: "Fili eqimattat allakkiaaniireerpoq.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "alreadyFiled",
  ],
});

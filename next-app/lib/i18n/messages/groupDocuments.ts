import { defineMessages, klCase } from "../core";

/** `/grupper/{slug}/dokumenter` and one document's own page. */
export default defineMessages({
  da: {
    unknown: "Ukendt",
    loadingDocument: "Indlæser dokument...",
    save: "Gem",
    saving: "Gemmer…",
    create: "Opret",
    creating: "Opretter…",
    rename: "Omdøb",
    delete: "Slet",
    deleting: "Sletter…",
    copiedBang: "Kopieret!",
    tryAgain: "Prøv igen",
    copyLink: "Kopiér link",

    // move dialog
    moveToFolder: "Flyt til mappe",
    moveIntro: "Vælg en mappe, eller lad filen ligge uden for mapperne.",
    noFolder: "Direkte i Dokumenter",
    currentLocation: "(ligger her)",
    newFolderPlaceholder: "Ny mappe…",

    // rename dialog
    renameDocument: "Omdøb dokument",
    renameIntro: "Navnet er det, der står på hylden. Selve filen beholder sit filnavn.",
    documentName: "Dokumentets navn",

    // folder name dialog
    newFolder: "Ny mappe",
    renameFolder: "Omdøb mappe",
    newFolderIntro: "Mappen bliver tom. Du kan flytte filer ind i den bagefter.",
    renameFolderIntro: "Filerne i mappen bliver, hvor de er — de står bare under det nye navn.",
    folderName: "Mappens navn",
    folderNamePlaceholder: "Fx Referater",
    folderTaken: (name: string) => `Gruppen har allerede en mappe, der hedder ${name}.`,
    folderTakenRename: (name: string) =>
      `Gruppen har allerede en mappe, der hedder ${name}. Vælg et andet navn — mapper bliver ikke lagt sammen.`,
    createFolder: "Opret mappe",

    // folder card
    fileCount: (n: number) => (n === 1 ? "1 fil" : `${n} filer`),
    folderActions: (name: string) => `Handlinger for mappen ${name}`,
    deleteFolder: "Slet mappe",
    deleteFolderTitle: (name: string, n: number) =>
      n === 0
        ? `Slet mappen ${name}?`
        : n === 1
          ? `Slet mappen ${name} og filen i den?`
          : `Slet mappen ${name} og alle ${n} filer?`,
    folderIsEmpty: "Mappen er tom.",
    deleteFolderWarning:
      "Filerne slettes for alle i gruppen. Det kan ikke fortrydes. Vil du beholde dem, så flyt dem ud af mappen først.",
    deleteFolderAndFiles: "Slet mappe og filer",

    // document row
    copyPermanentLink: "Kopiér et permanent link til dokumentet",
    replaceTitle: "Udskift filen — dokumentet beholder sit navn og sin mappe",
    replacing: "Udskifter…",
    replace: "Udskift",
    replaceFile: "Udskift filen",
    move: "Flyt",
    deleteDocument: "Slet dokument",
    documentActions: (title: string) => `Handlinger for ${title}`,
    replaceFileBehind: (title: string) => `Udskift filen bag ${title}`,
    deleteDocumentTitle: "Slet dokumentet?",
    deleteDocumentDescription: (title: string) =>
      `"${title}" fjernes fra gruppens dokumenter. Det kan ikke fortrydes.`,

    // the page
    documentsTitle: (group: string) => `Dokumenter — ${group}`,
    dropInFolder: (folder: string) => `Slip filerne i ${folder}`,
    dropHere: "Slip filerne her",
    allDocuments: "← Alle dokumenter",
    searchPlaceholder: "Søg i dokumenter...",
    /** Field names: the placeholders' words, which are gone once you type (OSO-1339). */
    searchLabel: "Søg i dokumenter",
    newFolderLabel: "Ny mappe",
    uploading: "Uploader...",
    uploadTo: (folder: string) => `Upload til ${folder}`,
    uploadDocument: "Upload dokument",
    uploadFailed: "Filen kunne ikke lægges op. Tjek at filtypen er tilladt, og prøv igen.",
    // a whole folder at once (OSO-1144)
    uploadFolder: "Upload mappe",
    uploadingProgress: (done: number, total: number) => `Uploader ${done} af ${total} filer…`,
    folderUploaded: (n: number, folder: string | null) =>
      `${n === 1 ? "1 fil" : `${n} filer`} lagt op${folder ? ` i ${folder}` : ""}.`,
    folderSkipped: (names: string[]) =>
      `${names.length === 1 ? "1 fil" : `${names.length} filer`} kunne ikke lægges op, tjek at filtypen er tilladt: ${names.join(", ")}.`,
    folderTooBig: (max: number) =>
      `Der kan højst lægges ${max} filer op ad gangen. Del mappen op, og læg den op i flere omgange.`,
    folderEmpty: "Mappen har ingen filer, der kan lægges op.",
    createFolderFailed: "Mappen kunne ikke oprettes. Prøv et andet navn.",
    noSearchMatch: "Ingen dokumenter matcher din søgning",
    emptyFolder: "Mappen er tom",
    noLooseFiles: "Ingen filer uden for mapperne",
    noDocumentsYet: "Ingen dokumenter delt endnu",
    uploadFirst: "Upload det første dokument for at komme i gang",
    fetching: "Henter...",
    showMoreDocuments: "Vis flere dokumenter",
    documentCount: (n: number) => (n === 1 ? "1 dokument" : `${n} dokumenter`),

    // one document
    documentNotFound: "Dokumentet findes ikke.",
    documentNotFoundHelp: "Det kan være fjernet, eller ligge i en gruppe du ikke er med i.",
    openFile: "Åbn filen",
    allDocumentsIn: (group: string) => `← Alle dokumenter i ${group}`,

    // a file on a post or comment, filed in the documents (OSO-1143)
    addToDocumentsTitle: "Tilføj til gruppens dokumenter",
    addToDocumentsAction: "Tilføj til dokumenter",
    pickFolderFor: (name: string) => `Vælg en mappe til ${name}.`,
    pickAnotherFile: "Vælg en anden fil",
    addedToDocuments: "Filen ligger nu i gruppens dokumenter.",
    goToDocuments: "Gå til dokumenter",
    addToDocumentsFailed: "Filen kunne ikke tilføjes. Prøv igen.",
    pickFileToFile: "Vælg den fil, der skal i dokumenterne.",
    alreadyInDocuments: "Filen ligger allerede i gruppens dokumenter.",
  },
  en: {
    unknown: "Unknown",
    loadingDocument: "Loading document...",
    save: "Save",
    saving: "Saving…",
    create: "Create",
    creating: "Creating…",
    rename: "Rename",
    delete: "Delete",
    deleting: "Deleting…",
    copiedBang: "Copied!",
    tryAgain: "Try again",
    copyLink: "Copy link",

    moveToFolder: "Move to folder",
    moveIntro: "Choose a folder, or leave the file outside the folders.",
    noFolder: "Directly in Documents",
    currentLocation: "(it's here)",
    newFolderPlaceholder: "New folder…",

    renameDocument: "Rename document",
    renameIntro: "The name is what's shown on the shelf. The file itself keeps its filename.",
    documentName: "Document name",

    newFolder: "New folder",
    renameFolder: "Rename folder",
    newFolderIntro: "The folder starts empty. You can move files into it afterwards.",
    renameFolderIntro: "The files in the folder stay where they are, just under the new name.",
    folderName: "Folder name",
    folderNamePlaceholder: "E.g. Minutes",
    folderTaken: (name) => `The group already has a folder called ${name}.`,
    folderTakenRename: (name) =>
      `The group already has a folder called ${name}. Choose another name, as folders aren't merged.`,
    createFolder: "Create folder",

    fileCount: (n) => (n === 1 ? "1 file" : `${n} files`),
    folderActions: (name) => `Actions for the folder ${name}`,
    deleteFolder: "Delete folder",
    deleteFolderTitle: (name, n) =>
      n === 0
        ? `Delete the folder ${name}?`
        : n === 1
          ? `Delete the folder ${name} and the file in it?`
          : `Delete the folder ${name} and all ${n} files?`,
    folderIsEmpty: "The folder is empty.",
    deleteFolderWarning:
      "The files are deleted for everyone in the group. This can't be undone. To keep them, move them out of the folder first.",
    deleteFolderAndFiles: "Delete folder and files",

    copyPermanentLink: "Copy a permanent link to the document",
    replaceTitle: "Replace the file. The document keeps its name and folder",
    replacing: "Replacing…",
    replace: "Replace",
    replaceFile: "Replace the file",
    move: "Move",
    deleteDocument: "Delete document",
    documentActions: (title) => `Actions for ${title}`,
    replaceFileBehind: (title) => `Replace the file behind ${title}`,
    deleteDocumentTitle: "Delete the document?",
    deleteDocumentDescription: (title) =>
      `"${title}" will be removed from the group's documents. This can't be undone.`,

    documentsTitle: (group) => `Documents — ${group}`,
    dropInFolder: (folder) => `Drop the files in ${folder}`,
    dropHere: "Drop the files here",
    allDocuments: "← All documents",
    searchPlaceholder: "Search documents...",
    searchLabel: "Search documents",
    newFolderLabel: "New folder",
    uploading: "Uploading...",
    uploadTo: (folder) => `Upload to ${folder}`,
    uploadDocument: "Upload document",
    uploadFailed: "Couldn't upload the file. Check that the file type is allowed and try again.",
    uploadFolder: "Upload folder",
    uploadingProgress: (done, total) => `Uploading ${done} of ${total} files…`,
    folderUploaded: (n, folder) =>
      `${n === 1 ? "1 file" : `${n} files`} uploaded${folder ? ` to ${folder}` : ""}.`,
    folderSkipped: (names) =>
      `${names.length === 1 ? "1 file" : `${names.length} files`} could not be uploaded, check that the file type is allowed: ${names.join(", ")}.`,
    folderTooBig: (max) =>
      `At most ${max} files can be uploaded at a time. Split the folder up and upload it in several goes.`,
    folderEmpty: "The folder has no files that can be uploaded.",
    createFolderFailed: "Couldn't create the folder. Try another name.",
    noSearchMatch: "No documents match your search",
    emptyFolder: "The folder is empty",
    noLooseFiles: "No files outside the folders",
    noDocumentsYet: "No documents shared yet",
    uploadFirst: "Upload the first document to get started",
    fetching: "Loading...",
    showMoreDocuments: "Show more documents",
    documentCount: (n) => (n === 1 ? "1 document" : `${n} documents`),

    documentNotFound: "This document doesn't exist.",
    documentNotFoundHelp: "It may have been removed, or be in a group you're not in.",
    openFile: "Open the file",
    allDocumentsIn: (group) => `← All documents in ${group}`,

    addToDocumentsTitle: "Add to the group's documents",
    addToDocumentsAction: "Add to documents",
    pickFolderFor: (name) => `Choose a folder for ${name}.`,
    pickAnotherFile: "Choose another file",
    addedToDocuments: "The file is now in the group's documents.",
    goToDocuments: "Go to documents",
    addToDocumentsFailed: "The file could not be added. Try again.",
    pickFileToFile: "Choose the file to add.",
    alreadyInDocuments: "The file is already in the group's documents.",
  },
  kl: {
    loadingDocument: "Allakkiaq aaneqarpoq...",
    unknown: "Ilisimaneqanngitsoq",
    save: "Toqqoruk",
    saving: "Toqqorneqarpoq…",
    create: "Pilersiguk",
    creating: "Pilersinneqarpoq…",
    rename: "Atseqqiguk",
    delete: "Peeruk",
    deleting: "Peerneqarpoq…",
    copiedBang: "Assilineqarpoq",
    tryAgain: "Misileeqqigit",
    copyLink: "Linki assiliguk",

    // move dialog
    moveToFolder: "Mappimut nuuguk",
    moveIntro: "Mappimik toqqaagit, imaluunniit fili mappit avataanniitiinnaruk.",
    noFolder: "Allakkiani toqqaannartumik",
    currentLocation: "(maaniippoq)",
    newFolderPlaceholder: "Mappi nutaaq…",

    // rename dialog
    renameDocument: "Allakkiaq atseqqiguk",
    renameIntro: "Ateq tassa allattorsimaffimmi takutinneqartoq. Filip nammineq atia allanngortinneqassanngilaq.",
    documentName: "Allakkiap atia",

    // folder name dialog
    newFolder: "Mappi nutaaq",
    renameFolder: "Mappi atseqqiguk",
    newFolderIntro: "Mappi imaqassanngilaq. Kingorna filit nuussinnaavatit.",
    renameFolderIntro: "Filit mappimiiginnassapput - atitaavanni nassaarineqarsinnaapput.",
    folderName: "Mappip atia",
    folderNamePlaceholder: "Ass. Imaqarniliat",
    folderTaken: (name) => `Mappi ${name} eqimattani pigineqareerpoq.`,
    folderTakenRename: (name) =>
      `Mappi ${name} eqimattami pigineqareerpoq. Allamik atseruk — mappit ataatsimut ilineqassanngillat.`,
    createFolder: "Mappimik pilersitsigit",

    // folder card
    fileCount: (n) => (n === 1 ? "fili 1" : `filit ${n}`),
    folderActions: (name) => `Mappi ${name}: iliuutsit`,
    deleteFolder: "Mappi peeruk",
    deleteFolderTitle: (name, n) =>
      n === 0
        ? `Mappi ${name} peerniarpiuk?`
        : n === 1
          ? `Mappi ${name} filialu peerniarpigit?`
          : `Mappi ${name} filillu ${n}-t tamaasa peerniarpigit?`,
    folderIsEmpty: "Mappi imaqanngilaq.",
    deleteFolderWarning:
      "Filit mappiniittut tamarmik piissapput. Utertinneqarsinnaanngillat. Pigiinnarusukkukkit mappimit nuukkit.",
    deleteFolderAndFiles: "Mappi filillu piikkit",

    // document row
    copyPermanentLink: "Allakkiamut linki piujuartussaq assiliuk",
    replaceTitle: "Fili taarseruk - allakkiap atini mappinilu pigiinnassavai.",
    replacing: "Taarserneqarpoq…",
    replace: "Taarseruk",
    replaceFile: "Fili taarseruk",
    move: "Nuuguk",
    deleteDocument: "Allakkiaq peeruk",
    documentActions: (title) => `${title}: iliuutsit`,
    replaceFileBehind: (title) => `${title}: fili taarseruk`,
    deleteDocumentTitle: "Allakkiaq peerniarpiuk?",
    deleteDocumentDescription: (title) =>
      `"${title}" eqimattat allakkiaannit peerneqassaaq. Utertinneqarsinnaanngilaq.`,

    // the page
    documentsTitle: (group) => `Allagaatit — ${klCase(group, "-mi", "-imi")}`,
    dropInFolder: (folder) => `Filit uunga iperakkit: ${folder}`,
    dropHere: "Filit maani iperakkit",
    allDocuments: "← Allakkiat tamaasa",
    searchPlaceholder: "Allagaatini ujaasigit",
    searchLabel: "Allagaatini ujaasigit",
    newFolderLabel: "Mappi nutaaq",
    uploading: "Ilineqarpoq...",
    uploadTo: (folder) => `Uunga ilisigit: ${folder}`,
    uploadDocument: "Allagaat iliguk",
    uploadFailed: "Fili ikkunneqarsinnaanngilaq. Filip suussusaa akuerisaanersoq misissoruk, taava misileeqqigit.",
    uploadFolder: "Mappi iliguk",
    uploadingProgress: (done, total) => `Ilineqarpoq: ${done}/${total}…`,
    folderUploaded: (n, folder) =>
      `${n === 1 ? "Fili 1 ilineqarpoq" : `Filit ${n} ilineqarput`}${folder ? `: ${folder}` : ""}.`,
    folderSkipped: (names) =>
      `Filit makku ilineqarsinnaanngillat, filip suussusaa akuerisaanersoq misissoruk: ${names.join(", ")}.`,
    folderTooBig: (max) =>
      `Filit ${max}-it amerlanerpaamik ataatsikkut ilineqarsinnaapput. Mappi agguaruk, arlaleriarlutillu iliguk.`,
    folderEmpty: "Mappimi filit ilineqarsinnaasut soqanngillat.",
    createFolderFailed: "Mappi pilersinneqarsinnaanngilaq. Allamik atseruk.",
    noSearchMatch: "Ujaasinermi allakkianik soqanngilaq",
    emptyFolder: "Mappi imaqanngilaq",
    noLooseFiles: "Mappit avataanni fileqanngilaq",
    noDocumentsYet: "Allagaatit suli siammarneqanngillat",
    uploadFirst: "Aallartisarlutit allagaat siulleq iliuk",
    fetching: "Utaqqilaarit...",
    showMoreDocuments: "Allakkiat allat takukkit.",
    documentCount: (n) => (n === 1 ? "allakkiaq 1" : `allakkiat ${n}`),

    // one document
    documentNotFound: "Allakkiaq piunngilaq.",
    documentNotFoundHelp: "Peerneqarsimasinnaavoq, imaluunniit eqimattani ilaasortaaffiginngisanni inissisimasinnaavoq.",
    openFile: "Fili ammaruk",
    allDocumentsIn: (group) => `← ${group}: allakkiat tamaasa`,

    addToDocumentsTitle: "Eqimattat allakkiaannut ilanngutiguk",
    addToDocumentsAction: "Allakkiannut ilanngutiguk",
    pickFolderFor: (name) => `Mappimik toqqaagit: ${name}`,
    pickAnotherFile: "Fili allamik toqqaagit",
    addedToDocuments: "Fili maanna eqimattat allakkiaaniippoq.",
    goToDocuments: "Allakkiat takukkit",
    addToDocumentsFailed: "Fili ilanngunneqarsinnaanngilaq. Misileeqqigit.",
    pickFileToFile: "Fili ilanngutissallugu toqqaruk.",
    alreadyInDocuments: "Fili eqimattat allakkiaaniireerpoq.",
  },
  // Greenlandic not yet reviewed: shown in Danish (OSO-1646).
  klPending: [
    "addToDocumentsAction", "addToDocumentsFailed", "addToDocumentsTitle", "addedToDocuments",
    "alreadyInDocuments", "folderEmpty", "folderSkipped", "folderTooBig", "folderUploaded",
    "goToDocuments", "noFolder", "pickAnotherFile", "pickFileToFile", "pickFolderFor",
    "searchLabel", "uploadFolder", "uploadingProgress",
  ],
});

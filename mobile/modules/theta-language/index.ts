import { requireOptionalNativeModule } from "expo";

/**
 * VoiceOver's language for the whole app (OSO-1339): the account's, see
 * ios/ThetaLanguageModule.swift. iOS only — Android's TalkBack reads with the
 * phone's language and has no app-wide setting. Null on Android, on the web,
 * in Expo Go and on builds from before the module.
 */
type ThetaLanguage = {
  setSpokenLanguage(tag: string): void;
};

export default requireOptionalNativeModule<ThetaLanguage>("ThetaLanguage");

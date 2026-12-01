Pod::Spec.new do |s|
  s.name           = 'ThetaLanguage'
  s.version        = '1.0.0'
  s.summary        = 'VoiceOver speaks the app in the account language'
  s.description    = 'Sets the app-wide accessibility language to the language chosen in Theta (OSO-1339)'
  s.author         = 'Theta'
  s.homepage       = 'https://theta.dk'
  s.license        = { :type => 'UNLICENSED' }
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }
end

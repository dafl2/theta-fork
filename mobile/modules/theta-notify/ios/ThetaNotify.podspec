Pod::Spec.new do |s|
  s.name           = 'ThetaNotify'
  s.version        = '1.0.0'
  s.summary        = 'Dismiss and clear Theta message notifications'
  s.description    = 'The app half of message notifications with faces (OSO-951)'
  s.author         = 'Theta'
  s.homepage       = 'https://theta.dk'
  s.license        = { :type => 'UNLICENSED' }
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Intents', 'UserNotifications'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }
end

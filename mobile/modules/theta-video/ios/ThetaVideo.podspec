Pod::Spec.new do |s|
  s.name           = 'ThetaVideo'
  s.version        = '1.0.0'
  s.summary        = 'Tone-map HDR videos to SDR and copy Photos library videos before upload'
  s.description    = 'iPhone HDR clips become SDR BT.709 before they go to Bunny (OSO-1157)'
  s.author         = 'Theta'
  s.homepage       = 'https://theta.dk'
  s.license        = { :type => 'UNLICENSED' }
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'CoreMedia', 'Photos'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }
end

import Server.Model

namespace Web.Server

theorem Authority.required_without_session (authority : Authority) (permission : String)
    (missing : authority.session = none) :
    authority.authorize (.required permission) = .unauthenticated := by
  simp [Authority.authorize, missing]

theorem Authority.required_with_session (authority : Authority) (session : Session) (permission : String)
    (present : authority.session = some session) :
    authority.authorize (.required permission) = .allow ↔ session.permissions.contains permission = true := by
  simp [Authority.authorize, present]

end Web.Server

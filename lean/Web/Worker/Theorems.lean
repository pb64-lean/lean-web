import Worker.Protocol

namespace Web.Worker

theorem accepted_header_matches (expected : Correlation) (received : Header)
    (accepted : Header.accepts expected received = true) :
    received.version = protocolVersion ∧ received.correlation = expected :=
  of_decide_eq_true accepted

theorem accepted_session_matches (session : Session) (received : Header)
    (accepted : session.accepts received = true) :
    received.version = protocolVersion ∧ received.correlation.session = session.identity ∧
      received.correlation ∈ session.pending := of_decide_eq_true accepted

theorem cancelled_job_rejected (session : Session) (job : Correlation) (version : Nat) :
    (session.cancel job).accepts ⟨version, job⟩ = false := by
  simp [Session.cancel, Session.accepts]

theorem restarted_session_rejects (session : Session) (identity : String) (header : Header) :
    (session.restart identity).accepts header = false := by
  simp [Session.restart, Session.accepts]

end Web.Worker

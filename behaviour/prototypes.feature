Feature: Handing a prototype to another conversation
  Background:
    Given a conversation handed in a login page

  @UC-PROTOTYPES-1
  Scenario: Another conversation revises it with permission
    When another conversation submits a revision with the token
    Then I see the revised version above the original

  @UC-PROTOTYPES-2
  Scenario: Knowing the prototype ID is not enough
    When another conversation submits a revision without the token
    Then the revision is refused and I see only the original
